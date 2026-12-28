"use strict";

/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * «Новый вид»: раздел «ИИ-агенты» (хаб и вкладки страницы агента) — клиентская сборка настоящих компонентов на
 * СИНТЕТИЧЕСКИХ данных (tests/e2e/ai-agents-next-fixtures.cjs; имена, заявки и сообщения выдуманы). Серверные действия
 * подменены записью вызова в `window.__harness.calls`, Supabase, Claude и маршрутизатор Next.js не проверяются:
 * проверяются вёрстка, токены нового вида, адаптив, клавиатура, доступность и то, что кнопки зовут те же действия.
 *
 *   node tests/e2e/ai-agents-next-static-render.cjs --screenshots [outDir] [--build-only]
 *     → снимки Playwright Chromium 1440×900, 1280×800, 390×844 (старт хаба C, «Все агенты» `?view=all` и «Работа агентов за
 *       7 дней» `?view=week`; «Чат» на весь
 *       экран, «Обзор», «История работы», запуск, «На одобрение», «Правила агента», «Настройки»; панели запуска и черновика)
 *       и проверки (JSON-строки, при нарушении код 1): нет ошибок консоли, нет горизонтальной прокрутки, нажимаемые ≥ 44 px,
 *       axe без нарушений, панели рисуются внутри корня нового вида, Esc закрывает, фокус возвращается на строку;
 *       «Одобрить», «Авто», «Сохранить» зовут прежние серверные действия с прежними полями. По умолчанию outDir —
 *       .impeccable/review (не коммитится).
 *       `--build-only` — только собрать страницы и пакет (для снимков вручную), без проверок.
 *
 * Главная и страница агента открываются и в других состояниях — параметрами адреса страницы: `?hub=<состояние>` (waiting — по
 * умолчанию, plain, running, running-staff, key, off, unsynced, preview, no-runs, unavailable, denied, not-ready; ещё many — все
 * семь агентов с правилами, many5 — пять с правилами и «+», muted — «Продажи» выключены, cur1 — куратор одной страны (роль с одним
 * агентом), preview-sales — просмотр роли «Продажи», unset — правил нет ни у кого (администратор), unset-staff — куратор Европы
 * (правил у его агента нет), no-direction — куратор без направления), `?view=all`
 * (главная — «Все агенты и их работа»), `?view=week` («Работа агентов за 7 дней»), `?agent=<ключ>`, `?drafts=<число ждущих>`,
 * `?fresh=1` (пустой «Чат») и `?poll=working` (опрос отвечает «идёт работа», пока не нажата «Остановить»); `fixture.search`
 * сцены (`tab`, `run`, `view`) остаётся прежним.
 * Нажимаемая цель ссылки-названия карточки (`after:absolute after:inset-0`) — вся карточка, если псевдоэлемент закрывает её целиком.
 * Известный отказ: «Кто запустил» на 972 px в «Истории работы» (так и на main); остальные проверки проходят.
 */

const { mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { rowA11yProblems } = require("./row-a11y-probe.cjs");
const { lazySettled } = require("./lazy-settled.cjs");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const { headerWrapViolations } = require("./layout-probes.cjs");

const ROOT = resolve(__dirname, "../..");
const LOGO_URL = pathToFileURL(join(ROOT, "public/brand/evo-logo.png")).href;
const VIEWPORTS = {
  d1440: { viewport: { width: 1440, height: 900 } },
  d1280: { viewport: { width: 1280, height: 800 } },
  m390: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
};
// Окна, где хаб тесен (раздел 2d): планшет и ноутбуки с невысоким окном; остальные проверки идут на `VIEWPORTS`.
const TIGHT = {
  d1024: { viewport: { width: 1024, height: 768 } },
  l1366x657: { viewport: { width: 1366, height: 657 } },
  l1280x620: { viewport: { width: 1280, height: 620 } },
};
// Узкие телефоны: только измерение шапок карточек (раздел 1b), остальные проверки идут на `VIEWPORTS`.
const NARROW = {
  m360: { viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
  m320: { viewport: { width: 320, height: 640 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
};
// Ширины рабочего стола для шапки «Чата» (раздел 10): помещается ли название агента целиком, видны ли все шесть вкладок и сколько в шапке строк.
// 1668–1760 — вокруг прежнего порога «в одну строку» (колонка 90rem = окно 1748 px), 1900–1920 — вокруг нынешнего (100rem = окно 1908 px).
const WIDE = Object.fromEntries([900, 1280, 1600, 1668, 1700, 1740, 1760, 1900, 1920].map((width) => [`w${width}`, { viewport: { width, height: 900 } }]));
const AGENT_KEYS = ["director", "sales", "curator-cn", "curator-my", "curator-eu", "curator-ae", "curator-tr"];
const SCENES = [
  { name: "hub", path: "/ai-agents", search: "" },
  { name: "hub-all", path: "/ai-agents", search: "view=all" },
  { name: "hub-week", path: "/ai-agents", search: "view=week" },
  { name: "chat", path: "/ai-agents/director", search: "" },
  { name: "overview", path: "/ai-agents/director", search: "tab=overview" },
  { name: "runs", path: "/ai-agents/director", search: "tab=runs" },
  { name: "runs-more", path: "/ai-agents/director", search: "tab=runs" },
  { name: "run", path: "/ai-agents/director", search: "tab=runs&run=11111111-1111-4111-8111-000000000001" },
  { name: "drafts", path: "/ai-agents/director", search: "tab=drafts" },
  { name: "drafts-all", path: "/ai-agents/director", search: "tab=drafts&show=all" },
  // Wazzup (WhatsApp только на чтение): черновики с кодом receive_only - строка говорит «Только чтение…», панель даёт «Скопировать текст».
  { name: "drafts-wazzup", path: "/ai-agents/director", search: "tab=drafts" },
  { name: "instructions", path: "/ai-agents/director", search: "tab=instructions" },
  { name: "settings", path: "/ai-agents/director", search: "tab=settings" },
];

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
    if (event.defaultPrevented) return;
    event.preventDefault();
    router.push(href);
  } });
}
module.exports = Link; module.exports.default = Link; module.exports.__esModule = true;
`;

/** Подмена серверных действий раздела: записывают вызов и отвечают так, как отвечает сервер. */
const ACTIONS_STUB = `
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rec = (name, form) => window.__harness.calls.push({ name, fields: form instanceof FormData ? Object.fromEntries(form) : form });
const saved = (form, message = null, extra = {}) => ({ status: "saved", code: null, message, requestId: form.get("request_id"), ...extra });
const EVENTS = [
  { id: "e1", at: "2026-10-27T10:20:00.000Z", kind: "user", text: "Подготовь недельный отчёт за прошлую неделю" },
  { id: "e2", at: "2026-10-27T10:20:02.000Z", kind: "tool_call", tool: "sales_report", label: "Отчёт продаж", argsSummary: "period=week", builtin: false },
  { id: "e3", at: "2026-10-27T10:20:04.000Z", kind: "tool_result", tool: "sales_report", ok: true, preview: "заявок 48" },
  { id: "e4", at: "2026-10-27T10:20:09.000Z", kind: "agent", text: "Готово: **48 заявок**, из них оплатили 6.\\n\\n- Китай: 21\\n- Малайзия: 14" },
  { id: "e5", at: "2026-10-27T10:20:10.000Z", kind: "status", status: "idle", stopReason: "end_turn" },
];
export async function updateAiAgentAction(_p, form) { rec("update", form); await wait(120); return saved(form, "Сохранено."); }
export async function setAiAgentEnabledAction(_p, form) { rec("enabled", form); await wait(120); return saved(form, "Сохранено."); }
export async function setAiAgentsPowerAction(_p, form) { rec("power", form); await wait(120); return saved(form, "Сохранено."); }
export async function saveAiAgentInstructionsAction(_p, form) { rec("saveInstructions", form); await wait(120); return saved(form, "Правила сохранены."); }
export async function syncAiAgentAction(_p, form) { rec("sync", form); await wait(120); return saved(form, "Агент синхронизирован с Claude."); }
export async function startAiAgentRunAction(_p, form) { rec("start", form); await wait(120); return saved(form, null, { runId: "11111111-1111-4111-8111-000000000099" }); }
export async function followUpAiAgentRunAction(_p, form) { rec("followUp", form); await wait(120); return saved(form, null, { runId: form.get("run_id") }); }
// ?poll=working: опрос отвечает «идёт работа», пока не вызвана «Остановить» (interruptAiAgentRunAction), потом — «закончил».
let stopped = false;
export async function pollAiAgentRunAction(runId, cursor) {
  rec("poll", { runId, cursor });
  await wait(60);
  if (new URLSearchParams(location.search).get("poll") === "working" && !stopped) {
    // События — «только что»: счётчик хода работы в чате считает от последнего сообщения, а не от даты стенда.
    const fresh = EVENTS.slice(0, 2).map((event, index) => ({ ...event, at: new Date(Date.now() - 12000 + index * 2000).toISOString() }));
    return { ok: true, poll: { run: { id: runId, status: "running", sendAuthority: false }, events: cursor ? [] : fresh, cursor: "c1", done: false, pollAfterMs: 60000 } };
  }
  return { ok: true, poll: { run: { id: runId, status: "completed", sendAuthority: false }, events: cursor ? [] : EVENTS, cursor: "c1", done: true, pollAfterMs: 0 } };
}
export async function interruptAiAgentRunAction(runId) { rec("interrupt", { runId }); stopped = true; return { ok: true }; }
export async function loadAiAgentRunTranscriptAction(runId) { rec("transcript", { runId }); await wait(80); return { ok: true, events: EVENTS, truncated: false }; }
export async function setAiAgentBrainAction(_p, form) { rec("brain", form); await wait(120); return saved(form); }
export async function decideAiAgentDraftAction(_p, form) {
  rec("decide", form); await wait(150);
  if (form.get("decision") === "discard") return saved(form, "Черновик отклонён.", { draftStatus: "discarded", failureCode: null });
  return saved(form, "Отправлено клиенту.", { draftStatus: "sent", failureCode: null });
}
`;

const CLIENT_ENTRY = `
import React from "react";
import { createRoot } from "react-dom/client";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { ImageConfigContext } from "next/dist/shared/lib/image-config-context.shared-runtime";
import { imageConfigDefault } from "next/dist/shared/lib/image-config";
import { AppShell } from "@/components/staff/AppShell";
import { NextAgentsView } from "@/components/staff/ai-agents-next/NextAgentsView";
import { NextAgentPage } from "@/components/staff/ai-agents-next/NextAgentPage";
import { AI_AGENT_CATALOG } from "@/lib/ai-agents/contract";
import { nextAgentDefaults, nextAgentsHasDefault } from "@/lib/server/ai-agents/next-defaults";
import { aiAgentsListOnly } from "@/lib/v3/ai-agents-view";
import { chatAgentOptions } from "@/components/staff/ai-agents-next/chat-model";
import { waitingElsewhere } from "@/components/staff/ai-agents-next/hub-wait";
const { makeFixtures } = require(${JSON.stringify(join(ROOT, "tests/e2e/ai-agents-next-fixtures.cjs"))});
const h = React.createElement;
const F = makeFixtures(AI_AGENT_CATALOG);
const fixture = JSON.parse(document.getElementById("fixture").textContent);
window.__harness = { pushes: [], calls: [], agentKeys: AI_AGENT_CATALOG.map((entry) => entry.key) };
const router = { push: (href) => window.__harness.pushes.push(href), replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {}, hmrRefresh() {} };
const params = new URLSearchParams(fixture.search);
const tab = params.get("tab") ?? "command";
const runId = params.get("run");
// Данные одной сцены в других состояниях — параметрами адреса файла: ?agent=<ключ> и ?drafts=<число ждущих> (страница агента), ?hub=<состояние> (главная):
// waiting (по умолчанию: строка «13 ждут решения»), plain (черновиков нет — строки нет),
// running / running-staff (идёт работа; второе — не администратор), key (ключ Claude не задан), off (ни один агент не включён),
// unsynced (агенты включены, но ни один не синхронизирован),
// preview (просмотр роли «Приёмная»), no-runs (за 7 дней агенты не запускались), unavailable / denied / not-ready (список агентов
// не прочитался, нет доступа, раздел готовится); ?view=all — «Все агенты и их работа», ?view=week — «Работа агентов за 7 дней».
// ?power=on|off — общий выключатель агентов (496): администратору кнопка, при off — строка «выключены».
const query = new URLSearchParams(location.search);
const agent = query.get("agent");
const drafts = query.get("drafts");
const fresh = query.get("fresh") === "1";
const hubMode = query.get("hub") ?? "waiting";
const viewParam = query.get("view") ?? params.get("view");
const hubView = viewParam === "all" || viewParam === "week" ? viewParam : "start";
// Данные сцены: запуск целиком; «последние 30 и есть ещё»; вкладка «Все» черновиков (по умолчанию — только ждущие, как отдаёт сервер).
const NEW_CHAT = { resume: { runId: null, sendAuthority: false, run: null }, conversations: [] };
const over = fresh ? NEW_CHAT : runId ? { runId, run: F.available(F.RUN_DETAIL), runs: null } : fixture.name === "drafts-wazzup" ? { drafts: F.available(F.DRAFTS_RECEIVE_ONLY) } : fixture.name === "runs-more" ? { runs: F.available({ runs: F.RUNS_MANY, hasMore: true }) } : params.get("show") === "all" ? { draftsFilter: "all" } : {};
let page;
// Каталог текстов читает сервер (страницы ai-agents): новому виду он приходит готовым, как и в сборке.
if (fixture.path === "/ai-agents") {
  // Правила и работа у «лишних» агентов (Европа, ОАЭ, Турция): many — у всех трёх, many5 — у Европы.
  const ruled = (keys) => Object.fromEntries(keys.map((key) => [key, { enabled: true, hasInstructionsOverride: true, sync: F.sync(), stats: F.stats({ draftsPending: 0 }) }]));
  const base = hubMode.startsWith("running") ? F.LIST_RUNNING : hubMode === "off" ? F.LIST_OFF : hubMode === "unsynced" ? F.LIST_UNSYNCED
    : hubMode === "plain" ? F.listVariant(Object.fromEntries(AI_AGENT_CATALOG.map((entry) => [entry.key, { stats: { draftsPending: 0 } }])))
      : hubMode === "no-runs" ? F.listVariant(Object.fromEntries(AI_AGENT_CATALOG.map((entry) => [entry.key, { stats: { runs7d: 0, failed7d: 0, costCents7d: 0 } }])))
        : hubMode === "many" ? F.listVariant(ruled(["curator-eu", "curator-ae", "curator-tr"])) : hubMode === "many5" ? F.listVariant(ruled(["curator-eu"]))
          : hubMode === "muted" ? F.listVariant({ sales: { enabled: false } })
            : hubMode === "unset" ? F.listVariant(Object.fromEntries(AI_AGENT_CATALOG.map((entry) => [entry.key, { hasInstructionsOverride: false }]))) : F.LIST;
  // Как отдаёт сервер (readAiAgents): сводка — суммы агентов списка; каждый видит только агентов своей роли: продажник — «Продажи»,
  // куратор одной страны — «Куратор Китай» (cur1) или «Куратор Европа», у которого правил ещё нет (unset-staff); просмотр роли
  // «Приёмная» — агентов-кураторов (и тех, у кого правил ещё нет). «Продажи (Closer)» — только руководителю продаж и
  // администратору: у продажника (sales-staff) и просмотра «Продажи» агентов нет, помощник в чате остаётся.
  const keys = hubMode === "running-staff" ? ["sales"] : hubMode === "cur1" ? ["curator-cn"] : hubMode === "unset-staff" ? ["curator-eu"]
    : hubMode === "no-direction" || hubMode === "preview-sales" || hubMode === "sales-staff" ? []
    : AI_AGENT_CATALOG.filter((entry) => hubMode !== "preview" || entry.groupKey === "curators").map((entry) => entry.key);
  const notAdmin = ["running-staff", "cur1", "unset-staff", "no-direction", "sales-staff"].includes(hubMode);
  const list = aiAgentsListOnly(notAdmin ? { ...base, isAdmin: false, canManage: false } : base, keys);
  const failure = { unavailable: "unavailable", denied: "denied", "not-ready": "not_ready" }[hubMode];
  const powerParam = query.get("power");
  const power = powerParam ? { off: powerParam === "off", canSwitch: !notAdmin, changedAt: powerParam === "off" ? "2026-12-28T05:00:00.000Z" : null, changedByName: powerParam === "off" ? "Администратор Пример" : null } : null;
  page = h(NextAgentsView, {
    power,
    read: failure ? { status: failure } : F.available(list), view: hubView, running: F.HUB_NOW.running,
    runtimeConfigured: hubMode !== "key", preview: hubMode.startsWith("preview"), previewRole: hubMode === "preview" ? "Приёмная" : hubMode === "preview-sales" ? "Продажи" : null,
    hasDefault: hubMode === "unset" ? {} : nextAgentsHasDefault(keys),
    // «Помощник в чате ОП» — отдел продаж и администратор (28.12.2026): у куратора и в просмотре роли «Приёмная» его нет.
    assistant: !["cur1", "unset-staff", "no-direction", "preview"].includes(hubMode), needsDirection: hubMode === "no-direction",
  });
} else {
  const base = F.detail(agent ?? "director");
  const detail = drafts ? { ...base, stats: { ...base.stats, draftsPending: Number(drafts) } } : base;
  // «На одобрение» несёт «Ещё N у других агентов» (страница агента читает список роли): здесь — администратор, все агенты.
  const props = F.bodyProps(tab, { ...(agent || drafts ? { ...over, detail } : over), ...(tab === "drafts" ? { elsewhere: waitingElsewhere(F.LIST, detail.key) } : {}),
    // «Мозг агента» на «Настройках»: ряд папок и пустая папка «Файлы».
    ...(tab === "settings" ? { brain: { root: F.available(F.brain()), read: F.available(F.brain("files")), folder: "files", hasCatalog: true, featureOn: true, requestIds: { upload: crypto.randomUUID(), retry: {}, company: {}, remove: {} } } } : {}) });
  // «Чат» получает от страницы агентов роли для переключателя и черновики своих разговоров (здесь — администратор, черновик разговора 1).
  const chat = tab === "command" ? { agents: chatAgentOptions(F.LIST, { runtimeConfigured: true, preview: false, hasDefault: nextAgentsHasDefault() }), drafts: F.RUN_DETAIL.drafts } : undefined;
  const off = query.get("power") === "off";
  page = h(NextAgentPage, { ...props, chat, defaults: nextAgentDefaults(props.detail.key, tab), power: off ? { off: true, canSwitch: true, changedAt: "2026-12-28T05:00:00.000Z", changedByName: "Администратор Пример" } : null });
}
createRoot(document.getElementById("root")).render(
  h(AppRouterContext.Provider, { value: router },
    h(PathnameContext.Provider, { value: fixture.path },
      h(SearchParamsContext.Provider, { value: params },
        h(ImageConfigContext.Provider, { value: { ...imageConfigDefault, unoptimized: true } },
          h("div", { className: "v3-world", "data-surface": "staff", "data-ui": "next" },
            h(AppShell, { actor: F.ACTOR, initialNotifications: null }, page)))))));
requestAnimationFrame(() => requestAnimationFrame(() => { document.documentElement.dataset.ready = "true"; }));
`;

/**
 * Нажимаемые элементы корня, у которых цель ниже 44 px: ссылки, кнопки, поля. Значок «?», флажок и переключатель увеличивают зону
 * нажатия псевдоэлементом `after` (общий вид набора, не этого раздела) и здесь не считаются. Ссылка-название карточки
 * (`after:absolute after:inset-0`) нажимается всей карточкой — картой набора или карточкой агента галереи: целью считается ближайший
 * позиционированный предок, но только если псевдоэлемент закрывает его целиком (иначе это обычная маленькая ссылка).
 * Выполняется в странице: `page.evaluate(smallTargets, rootSelector)`.
 */
function smallTargets(rootSelector) {
  const visible = (element) => { const box = element.getBoundingClientRect(); const style = getComputedStyle(element); return box.width > 0 && box.height > 0 && style.visibility !== "hidden"; };
  const target = (element) => {
    const after = getComputedStyle(element, "::after");
    if (after.position !== "absolute" || after.content === "none") return element;
    let box = element.parentElement;
    while (box && getComputedStyle(box).position === "static") box = box.parentElement;
    return box && parseFloat(after.width) >= box.clientWidth - 1 && parseFloat(after.height) >= box.clientHeight - 1 ? box : element;
  };
  return [...document.querySelectorAll(`${rootSelector.split(", ").map((one) => `${one} a, ${one} button, ${one} input:not([type=checkbox]), ${one} [role=combobox]`).join(", ")}`)]
    .filter((element) => visible(element) && !element.matches("[aria-label^=Пояснение], [role=switch], [role=checkbox]") && !element.closest(".sr-only"))
    .map((element) => ({ text: (element.textContent || element.getAttribute("aria-label") || element.tagName).trim().slice(0, 30), h: Math.round(target(element).getBoundingClientRect().height) }))
    .filter((box) => box.h < 44);
}

/**
 * Вкладки шапки страницы агента: влезают ли все шесть в свой ряд. Ряд (`nav[data-testid=v3-aia-tabs]`) прокручивается, и если ему тесно, последняя
 * вкладка («Настройки») уходит за край: `overflow` — на сколько px содержимое шире ряда, `hidden` — вкладки, правый край которых за краем ряда,
 * `rows` — сколько строк в шапке (1 — всё в одну линию). Выполняется в странице: `page.evaluate(tabStripClip)`.
 */
function tabStripClip() {
  const header = document.querySelector("[data-testid=v3-aia-head]");
  const strip = header.querySelector("nav[data-testid=v3-aia-tabs]");
  const box = strip.getBoundingClientRect();
  const hidden = [...strip.querySelectorAll("a")].filter((link) => link.getBoundingClientRect().right > box.right + 1).map((link) => link.textContent.trim().replace(/\s+/gu, " "));
  const rows = new Set([...header.firstElementChild.children].map((child) => Math.round(child.getBoundingClientRect().top))).size;
  return { clientWidth: strip.clientWidth, scrollWidth: strip.scrollWidth, overflow: strip.scrollWidth - strip.clientWidth, hidden, rows };
}

async function compileCss() {
  const postcss = require("postcss");
  const tailwind = require("@tailwindcss/postcss");
  const globalsPath = join(ROOT, "src/app/globals.css");
  const result = await postcss([tailwind({ base: ROOT, optimize: false })]).process(readFileSync(globalsPath, "utf8"), { from: globalsPath });
  const fonts = ["golos-text", "jetbrains-mono"].map((font) => {
    const dir = join(ROOT, "node_modules/@fontsource-variable", font);
    return readFileSync(join(dir, "wght.css"), "utf8").replaceAll("url(./files/", `url(${pathToFileURL(join(dir, "files")).href}/`);
  });
  const own = ["src/app/(staff)/staff.css", "src/app/(staff)/ai-agents.css", "src/app/(staff)/ai-agent.css"].map((file) => readFileSync(join(ROOT, file), "utf8"));
  return [...fonts, result.css, ...own].join("\n");
}

async function buildBundle(outFile) {
  const esbuild = require("esbuild");
  const plugin = {
    name: "ai-agents-next-harness",
    setup(build) {
      build.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
      build.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "", loader: "js" }));
      build.onResolve({ filter: /^next\/link$/ }, () => ({ path: "next-link", namespace: "link" }));
      build.onLoad({ filter: /.*/, namespace: "link" }, () => ({ contents: LINK_SHIM, resolveDir: ROOT, loader: "js" }));
      build.onResolve({ filter: /^@\/lib\/platform-ai-agents-actions$/ }, () => ({ path: "ai-actions", namespace: "ai-actions" }));
      build.onLoad({ filter: /.*/, namespace: "ai-actions" }, () => ({ contents: ACTIONS_STUB, resolveDir: ROOT, loader: "js" }));
      build.onResolve({ filter: /\.png$/ }, (args) => ({ path: resolve(args.resolveDir, args.path), namespace: "png" }));
      build.onLoad({ filter: /.*/, namespace: "png" }, () => ({ contents: `module.exports = { src: ${JSON.stringify(LOGO_URL)}, width: 1843, height: 842 };`, loader: "js" }));
      // Маскоты агентов — статический импорт картинок, как в сборке Next: настоящий файл (снимки с лицами), ширина и высота 200×200.
      build.onLoad({ filter: /\.webp$/ }, (args) => ({ contents: `module.exports = { src: ${JSON.stringify(pathToFileURL(args.path).href)}, width: 200, height: 200 };`, loader: "js" }));
      build.onLoad({ filter: /\.module\.css$/ }, () => ({ contents: "export default new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? key : undefined) });", loader: "js" }));
      build.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" }));
      // Остальные серверные действия (уведомления, переключатель) честно отказывают: раздел их не зовёт.
      build.onLoad({ filter: /[\\/]src[\\/].+\.tsx?$/ }, (args) => {
        const source = readFileSync(args.path, "utf8");
        if (!/^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*["']use server["']/u.test(source)) return undefined;
        const names = [...source.matchAll(/export\s+(?:async\s+)?(?:function|const|let)\s+([A-Za-z0-9_$]+)/gu)].map((match) => match[1]);
        return { contents: names.map((name) => `export async function ${name}() { throw new Error("harness: server action ${name} is not available"); }`).join("\n"), loader: "ts" };
      });
    },
  };
  await esbuild.build({
    stdin: { contents: CLIENT_ENTRY, resolveDir: ROOT, sourcefile: "ai-agents-next-entry.tsx", loader: "tsx" },
    bundle: true, outfile: outFile, format: "iife", platform: "browser", target: "chrome120", jsx: "automatic",
    tsconfig: join(ROOT, "tsconfig.json"), define: { "process.env.NODE_ENV": JSON.stringify("development") },
    banner: { js: "var process = globalThis.process || { env: { NODE_ENV: \"development\" } }; var __dirname = \"/\";" }, plugins: [plugin], logLevel: "error",
  });
}

function writePage(outDir, scene, css) {
  const path = join(outDir, `agents-${scene.name}.html`);
  writeFileSync(path, `<!DOCTYPE html><html lang="ru" data-theme="light" class="h-full antialiased"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>ИИ-агенты (синтетические данные)</title><style>${css}</style></head><body class="min-h-full"><div id="root"></div><script type="application/json" id="fixture">${JSON.stringify(scene)}</script><script src="ai-agents-next-bundle.js"></script></body></html>`);
  return path;
}

async function main() {
  const args = process.argv.slice(2);
  if (!args.includes("--screenshots")) throw new Error("usage: node tests/e2e/ai-agents-next-static-render.cjs --screenshots [outDir]");
  const outDir = resolve(args[args.indexOf("--screenshots") + 1] && !args[args.indexOf("--screenshots") + 1].startsWith("--") ? args[args.indexOf("--screenshots") + 1] : join(ROOT, ".impeccable/review"));
  mkdirSync(outDir, { recursive: true });
  await buildBundle(join(outDir, "ai-agents-next-bundle.js"));
  const css = await compileCss();
  const pages = Object.fromEntries(SCENES.map((scene) => [scene.name, writePage(outDir, scene, css)]));
  if (args.includes("--build-only")) {
    console.log(JSON.stringify({ built: Object.values(pages) }));
    return;
  }
  const { chromium } = require("playwright");
  const AxeBuilder = require("@axe-core/playwright").default;
  const browser = await chromium.launch();
  let failed = false;
  const report = (check, ok, detail) => {
    if (!ok) failed = true;
    console.log(JSON.stringify({ check, ok, detail }));
  };

  async function open(name, key, options = {}) {
    const context = await browser.newContext({ ...(VIEWPORTS[key] ?? NARROW[key] ?? WIDE[key] ?? TIGHT[key]), ...(options.context ?? {}), reducedMotion: "reduce" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
    page.on("console", (message) => { if (message.type() === "error" && !/notifications\/state/u.test(message.text())) errors.push(message.text()); });
    if (options.dialogs) page.on("dialog", (dialog) => options.dialogs(dialog));
    await page.goto(pathToFileURL(pages[name]).href + (options.query ? `?${options.query}` : ""), { waitUntil: "load" });
    await page.waitForSelector("html[data-ready=true]", { state: "attached", timeout: 15_000 });
    await lazySettled(page);
    await page.evaluate(() => document.fonts.ready);
    return { context, page, errors };
  }
  const shot = (page, name, options = {}) => page.screenshot({ path: join(outDir, `${name}.png`), ...options });
  const calls = (page) => page.evaluate(() => window.__harness.calls);
  const overlayOk = (page, selector) => page.evaluate((query) => {
    const element = document.querySelector(query);
    if (!element) return { found: false };
    const background = getComputedStyle(element).backgroundColor;
    return { found: true, insideWorld: Boolean(element.closest('.v3-world[data-ui="next"]')), opaque: !/rgba\(0, 0, 0, 0\)|transparent/u.test(background) };
  }, selector);
  const expectOverlay = async (page, label, selector) => {
    const result = await overlayOk(page, selector);
    report(`${label} inside the new-view root and opaque`, result.found && result.insideWorld && result.opaque, result);
  };
  const ROOT_SELECTOR = "[data-testid=v3-ai-agent-page], [data-testid=v3-ai-agents]";

  // 1. Каждая сцена на трёх ширинах: вёрстка, цели 44 px, axe, консоль.
  for (const scene of SCENES) {
    for (const key of Object.keys(VIEWPORTS)) {
      const label = `${key}/${scene.name}`;
      const { context, page, errors } = await open(scene.name, key);
      await shot(page, `agents-${scene.name}-${key}`, { fullPage: scene.name !== "chat" });
      // Ширина — заданная окну, а не `innerWidth`: у телефона (`isMobile`) окно само растягивается под содержимое, и сравнение с
      // `innerWidth` пропускало страницу в 406 px на 390 (#1549, скрытая подпись числа черновиков за краем ряда вкладок).
      const width = VIEWPORTS[key].viewport.width;
      report(`${label}: no horizontal scroll`, await page.evaluate((w) => document.documentElement.scrollWidth <= w + 1, width), await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]));
      const small = await page.evaluate(smallTargets, ROOT_SELECTOR);
      report(`${label}: targets >= 44px`, small.length === 0, small);
      const axe = await new AxeBuilder({ page }).include(ROOT_SELECTOR).analyze();
      report(`${label}: axe`, axe.violations.length === 0, axe.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`));
      report(`${label}: console clean`, errors.length === 0, errors);
      await context.close();
    }
  }

  // 1b. Шапки карточек на 360 и 320: бейдж («Готово», «5 · 1 с ошибкой») стоит рядом с заголовком, пока им вместе хватает места.
  for (const scene of SCENES) {
    for (const key of Object.keys(NARROW)) {
      const { context, page } = await open(scene.name, key);
      const wrapped = await page.evaluate(headerWrapViolations);
      report(`${key}/${scene.name}: card headers keep a badge or a short action beside the title`, wrapped.length === 0, wrapped);
      await context.close();
    }
  }

  // 2. Старт хаба C «Старт как ChatGPT» (выбор владельца 29.11.2026): тихая строка сверху, единственный h1 «Что поручить агентам?»,
  // плитки агентов роли — кнопки выбора, поле поручения выбранному агенту с его примерами, «N ждут решения», «Все агенты и их работа».
  const picksOf = (page) => page.locator("[data-testid^=v3-aia-pick-]").evaluateAll((items) => items.map((item) => ({ key: item.getAttribute("data-testid").slice("v3-aia-pick-".length), pressed: item.getAttribute("aria-pressed") })));
  // Кому уйдёт поручение — подпись поля («Поручение агенту «…»»); глазами — упоминание «@ Агент ×» в поле (холст P3 «Премиум»).
  const placeholderOf = (page) => page.locator("[data-testid=v3-aia-hub-input]").evaluate((field) => field.labels?.[0]?.textContent ?? null);
  const pressedOf = (page, agent) => page.locator(`[data-testid=v3-aia-pick-${agent}]`).getAttribute("aria-pressed");
  for (const key of ["d1280", "m390"]) {
    const { context, page, errors } = await open("hub", key);
    const phone = key === "m390";
    // Курсор в поле, если есть мышь или тачпад (`pointer: fine`); на телефоне фокус открыл бы клавиатуру — поле берут по нажатию.
    const caret = await page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? document.activeElement?.tagName);
    report(`${key}/hub: ${phone ? "the phone does not open the keyboard by itself" : "the caret is in the field when the start opens"}`, phone ? caret !== "v3-aia-hub-input" : caret === "v3-aia-hub-input", caret);
    if (!phone) {
      // Курсор в поле не отнимает ничего: Shift+Tab ведёт назад — через упоминание и плитки к «N ждут решения» и трём тихим ссылкам сверху.
      const seen = new Set();
      for (let step = 0; step < 14; step += 1) {
        await page.keyboard.press("Shift+Tab");
        seen.add(await page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? document.activeElement?.tagName));
      }
      report(`${key}/hub: with the caret in the field, Shift+Tab still reaches the pill, the tiles and the three quiet links`, ["v3-aia-pending", "v3-aia-pick-sales", "v3-aia-assistant", "v3-aia-week-link", "v3-aia-all"].every((id) => seen.has(id)), [...seen]);
    }
    report(`${key}/hub: the start has no agent rows, island, stat tiles, dark strip or mascots`, (await page.locator("[data-testid^=v3-aia-row-], [data-testid=v3-aia-island], [data-slot=stat-tile], [data-testid=v3-aia-now], main img").count()) === 0, null);
    const headings = (await page.locator("h1").allInnerTexts()).map((text) => text.trim());
    report(`${key}/hub: the one h1 is «Что поручить агентам?»`, JSON.stringify(headings) === JSON.stringify(["Что поручить агентам?"]), headings);
    // Числа недели — своей страницей (решение Айвара 29.11.2026): на компьютере сверху три тихие ссылки («Все агенты», «Работа за
    // 7 дней», помощник); на телефоне («без перегруза», холст P3) — только «Все агенты →» под примерами.
    const weekLink = page.locator("[data-testid=v3-aia-week-link]");
    const startText = (await page.locator("[data-testid=v3-ai-agents]").innerText()).replace(/\s+/gu, " ");
    const quiet = await Promise.all(["v3-aia-all", "v3-aia-week-link", "v3-aia-assistant", "v3-aia-all-phone"].map((testid) => page.locator(`[data-testid=${testid}]`).isVisible()));
    report(`${key}/hub: no 7-day numbers on the start; ${phone ? "only «Все агенты →» below the starters" : "«Все агенты», «Работа за 7 дней» in the top bar, the assistant tile in the row"}`, !/За 7 дней:|без ошибок|\d+ запуск/u.test(startText) && JSON.stringify(quiet) === JSON.stringify(phone ? [false, false, false, true] : [true, true, true, false]) && (phone || ((await weekLink.innerText()).trim() === "Работа за 7 дней" && (await weekLink.getAttribute("href")) === "/ai-agents?view=week")), { quiet, text: startText.slice(0, 120) });
    // Фон старта — тот же узор Эви, что у чата агента; «[N] ждут решения →» — чип над заголовком (вариант V2).
    const look = await page.evaluate(() => {
      const main = document.querySelector("[data-testid=v3-ai-agents]");
      const chip = document.querySelector("[data-testid=v3-aia-pending]").getBoundingClientRect();
      return { evi: main.classList.contains("v3-evi-bg") && getComputedStyle(main, "::before").maskImage !== "none", chipAbove: chip.bottom <= document.querySelector("h1").getBoundingClientRect().top, chipHeight: Math.round(chip.height) };
    });
    report(`${key}/hub: the start has the chat's Эви background and the «ждут решения» chip above the h1`, look.evi && look.chipAbove && look.chipHeight >= 44, look);
    // Слов под плитками нет: знак в углу — только у того, у кого беда («!» на красном круге); слова — в имени кнопки и подсказке.
    const signs = await page.locator("[data-testid^=v3-aia-sign-]").evaluateAll((items) => items.map((item) => `${item.getAttribute("data-testid").slice("v3-aia-sign-".length)}:${item.getAttribute("data-sign")}`));
    report(`${key}/hub: no words under the tiles; only the failed agent has a sign («!»)`, JSON.stringify(signs) === JSON.stringify(["curator-cn:problem"]) && (await page.locator("[data-testid^=v3-aia-word-]").count()) === 0, signs);
    const corner = await page.evaluate(() => {
      const sign = document.querySelector("[data-testid=v3-aia-sign-curator-cn]");
      const tile = sign.closest(".relative").firstElementChild.getBoundingClientRect();
      const cell = sign.closest("[data-testid^=v3-aia-pick-]").getBoundingClientRect();
      const box = sign.getBoundingClientRect();
      const fill = getComputedStyle(sign).backgroundColor;
      return { dx: Math.round(box.left + box.width / 2 - tile.right), dy: Math.round(box.top + box.height / 2 - tile.bottom), inCell: box.bottom <= cell.bottom + 0.5 && box.right <= cell.right + 0.5, size: Math.round(box.width), fill, glyph: Boolean(sign.querySelector("svg")) };
    });
    report(`${key}/hub: the «!» sits on the tile's bottom-right corner inside its cell, red with a white glyph`, Math.abs(corner.dx) <= 6 && Math.abs(corner.dy) <= 6 && corner.inCell && corner.size >= 16 && corner.fill === "rgb(180, 35, 24)" && corner.glyph, corner);
    const failedTile = page.locator("[data-testid=v3-aia-pick-curator-cn]");
    report(`${key}/hub: the failed tile says it in its name and tooltip`, (await failedTile.getAttribute("title")) === "Куратор Китай — последний запуск не удался" && (await page.getByRole("button", { name: "Куратор Китай — последний запуск не удался" }).count()) === 1, await failedTile.getAttribute("title"));
    const picks = await picksOf(page);
    report(`${key}/hub: tiles of the role's agents in a fixed order, the first ready one pressed`, JSON.stringify(picks) === JSON.stringify([{ key: "sales", pressed: "true" }, { key: "director", pressed: "false" }, { key: "curator-cn", pressed: "false" }, { key: "curator-my", pressed: "false" }]), picks);
    report(`${key}/hub: the field is for the pressed agent, «Авто» on its line`, (await placeholderOf(page)) === "Поручение агенту «Продажи (Closer)»" && (await page.locator("[data-testid=v3-aia-note-auto]").count()) === 1, await placeholderOf(page));
    // «Авто вкл» на телефоне — со смыслом словами («Авто · без одобрения»), не голым ярлыком; поле ссылается на неё `aria-describedby`.
    const autoSaid = (await page.locator("[data-testid=v3-aia-note-auto]").innerText()).split("Авто включён")[0].replace(/\s+/gu, " ").trim();
    const described = await page.locator("[data-testid=v3-aia-hub-input]").evaluate((field) => (field.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" "));
    report(`${key}/hub: «Авто» says what it means (${phone ? "«Авто · без одобрения»" : "«Авто вкл · пишет клиентам без одобрения»"}) and the field is described by it`, autoSaid === (phone ? "Авто · без одобрения" : "Авто вкл · пишет клиентам без одобрения") && /Авто включён: агент пишет клиентам без одобрения/u.test(described), { autoSaid, described });
    // «+» агентов без правил — только администратору и только на компьютере: за чертой, в «Правила агента» первого из них.
    const rulesTile = page.locator("[data-testid=v3-aia-rules-pick]");
    report(`${key}/hub: «+» of the agents without rules ${phone ? "is not on the phone" : "opens the first one's rules"}`, phone ? !(await rulesTile.isVisible()) : (await rulesTile.isVisible()) && (await rulesTile.getAttribute("href")) === "/ai-agents/curator-eu?tab=instructions", null);
    // Выбор плитки: нажатием (на телефоне — касанием) и с клавиатуры; поле и строка под ним — о выбранном агенте.
    await page.locator("[data-testid=v3-aia-pick-curator-cn]").click();
    const failedLink = page.locator("[data-testid=v3-aia-note-link]");
    report(`${key}/hub: a tile press picks the agent; its failed last run is said under the field with «Посмотреть»`, (await pressedOf(page, "curator-cn")) === "true" && (await pressedOf(page, "sales")) === "false" && (await placeholderOf(page)) === "Поручение агенту «Куратор Китай»" && (await failedLink.getAttribute("href")) === "/ai-agents/curator-cn?tab=runs", await placeholderOf(page));
    // Беда выбранного агента: на телефоне — отдельная строка на всю ширину над кнопкой, в одну строку и без точек-разделителей; на компьютере — рядом.
    const trouble = await page.evaluate(() => {
      const row = document.querySelector("[data-testid=v3-aia-note]");
      const box = row.getBoundingClientRect();
      const form = row.closest("form").getBoundingClientRect();
      const send = document.querySelector("[data-testid=v3-aia-hub-send]").getBoundingClientRect();
      const dots = [...row.children].filter((child) => child.getAttribute("aria-hidden") === "true" && getComputedStyle(child).display !== "none").length;
      return { width: Math.round(box.width), form: Math.round(form.width), above: box.bottom <= send.top + 1, height: Math.round(box.height), dots };
    });
    report(`${key}/hub: the failed run ${phone ? "is its own full-width line above the button, on one line, without a stray «·»" : "stands beside the button with one «·» before «Посмотреть»"}`, phone
      ? trouble.width >= trouble.form - 44 && trouble.above && trouble.height <= 48 && trouble.dots === 0
      : !trouble.above && trouble.dots === 1, trouble);
    // Упоминание в поле — «@ Китай ×» на телефоне, «@ Куратор Китай ×» на компьютере; «×» снимает выбор и ведёт фокус к плиткам.
    const mention = (await page.locator("[data-testid=v3-aia-mention]").innerText()).replace(/\s+/gu, " ").trim();
    await page.locator("[data-testid=v3-aia-mention-clear]").click();
    await page.waitForFunction(() => document.activeElement?.getAttribute("data-testid")?.startsWith("v3-aia-pick-"), null, { timeout: 2000 }).catch(() => null);
    const cleared = await page.evaluate(() => ({ pressed: document.querySelectorAll("[data-testid^=v3-aia-pick-][aria-pressed=true]").length, mention: Boolean(document.querySelector("[data-testid=v3-aia-mention]")), send: document.querySelector("[data-testid=v3-aia-hub-send]").disabled, focus: document.activeElement?.getAttribute("data-testid") }));
    report(`${key}/hub: the field shows «@ agent ×»; × clears the pick back to the tiles`, mention === (phone ? "@ Китай" : "@ Куратор Китай") && cleared.pressed === 0 && !cleared.mention && cleared.send && /^v3-aia-pick-/u.test(cleared.focus ?? ""), { mention, cleared });
    await page.locator("[data-testid=v3-aia-pick-curator-cn]").click();
    if (phone) {
      await page.locator("[data-testid=v3-aia-pick-sales]").click();
    } else {
      await page.locator("[data-testid=v3-aia-pick-director]").focus();
      await page.keyboard.press("Enter");
      report(`${key}/hub: Enter on a focused tile picks it`, (await pressedOf(page, "director")) === "true" && (await placeholderOf(page)) === "Поручение агенту «Директор / Аналитик»" && (await page.locator("[data-testid=v3-aia-note]").count()) === 0, await placeholderOf(page));
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Space");
      report(`${key}/hub: Shift+Tab reaches the previous tile and Space picks it`, (await pressedOf(page, "sales")) === "true" && (await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))) === "v3-aia-pick-sales", null);
    }
    // Пример кладётся в поле; «Поручить» зовёт то же действие, что чат агента, и открывает разговор (`?run=`).
    await page.locator("[data-testid=v3-aia-chips] button").first().click();
    report(`${key}/hub: a starter fills the field`, (await page.locator("[data-testid=v3-aia-hub-input]").inputValue()) === "Покажи неотвеченные чаты WhatsApp и подготовь ответы", null);
    await page.locator("[data-testid=v3-aia-hub-send]").click();
    await page.waitForFunction(() => window.__harness.pushes.length > 0, null, { timeout: 5000 }).catch(() => null);
    const sent = await page.evaluate(() => ({ calls: window.__harness.calls.filter((call) => call.name === "start").map((call) => ({ ...call.fields, request_id: Boolean(call.fields.request_id) })), pushes: window.__harness.pushes }));
    report(`${key}/hub: send starts a run like the agent chat and opens its conversation`, JSON.stringify(sent) === JSON.stringify({ calls: [{ request_id: true, key: "sales", text: "Покажи неотвеченные чаты WhatsApp и подготовь ответы", send_authority: "0" }], pushes: ["/ai-agents/sales?run=11111111-1111-4111-8111-000000000099"] }), sent);
    const pending = page.locator("[data-testid=v3-aia-pending]");
    report(`${key}/hub: «N ждут решения» counts the waiting drafts and opens the busiest agent's queue`, (await pending.innerText()).replace(/\s+/gu, " ").includes("13 ждут решения") && (await pending.getAttribute("href")) === "/ai-agents/sales?tab=drafts", await pending.innerText());
    report(`${key}/hub: the pill names the agent whose queue it opens and how many are there («Продажи 7» of 13), in one line`, (await page.locator("[data-testid=v3-aia-pending-agent]").innerText()).replace(/\s+/gu, " ") === "· Продажи 7" && (await pending.evaluate((link) => link.getBoundingClientRect().height)) <= 48, await page.locator("[data-testid=v3-aia-pending-agent]").innerText());
    report(`${key}/hub: «Все агенты и их работа» opens the detailed list`, (await page.locator("[data-testid=v3-aia-all]").getAttribute("href")) === "/ai-agents?view=all", null);
    report(`${key}/hub: console clean`, errors.length === 0, errors);
    await context.close();
  }

  // 2a. «Все агенты и их работа» (`?view=all`): своя шапка с возвратом на старт, строки вида v2, «правил пока нет» одной строкой,
  // «N ждут решения»; поля поручения и плиток здесь нет.
  for (const key of ["d1280", "m390"]) {
    const { context, page, errors } = await open("hub-all", key);
    const phone = key === "m390";
    const headings = (await page.locator("h1").allInnerTexts()).map((text) => text.trim());
    report(`${key}/hub-all: the one h1 is «Все агенты», the back link returns to the start`, JSON.stringify(headings) === JSON.stringify(["Все агенты"]) && (await page.locator("[data-testid=v3-aia-back]").getAttribute("href")) === "/ai-agents", headings);
    report(`${key}/hub-all: no field and no tiles`, (await page.locator("[data-testid=v3-aia-composer], [data-testid^=v3-aia-pick-]").count()) === 0, null);
    const allWeek = page.locator("[data-testid=v3-aia-week-link]");
    report(`${key}/hub-all: the header has «Работа за 7 дней →» instead of the numbers`, (await allWeek.isVisible()) && (await allWeek.getAttribute("href")) === "/ai-agents?view=week" && !(await page.locator("[data-testid=v3-ai-agents]").innerText()).includes("За 7 дней:"), null);
    const rows = await page.locator("[data-testid^=v3-aia-row-]").evaluateAll((items) => items.map((item) => item.getAttribute("data-testid").slice("v3-aia-row-".length)));
    report(`${key}/hub-all: agents are one list, most waiting first`, JSON.stringify(rows) === JSON.stringify(["sales", "director", "curator-my", "curator-cn"]), rows);
    const title = page.locator("[data-testid=v3-aia-row-director] a[data-queue-open]");
    report(`${key}/hub-all: the row name opens the agent overview`, (await title.getAttribute("href")) === "/ai-agents/director?tab=overview" && (await title.innerText()) === "Директор / Аналитик", null);
    report(`${key}/hub-all: role line is not on the row`, !(await page.locator("[data-testid=v3-aia-row-director]").innerText()).includes("Считает продажи"), null);
    report(`${key}/hub-all: agents without rules are one row`, (await page.locator("[data-testid=v3-aia-rules-row]").innerText()).replace(/\s+/gu, " ").startsWith("Европа, ОАЭ, Турция"), null);
    report(`${key}/hub-all: «Авто» only on the agent that writes by itself`, (await page.locator("[data-testid^=v3-aia-auto-]").count()) === 1 && (await page.locator("[data-testid=v3-aia-auto-sales]").count()) === 1, null);
    // «Поручить» в строке — только на компьютере, появляется под курсором; на телефоне строка ведёт к агенту.
    if (!phone) {
      const ask = page.locator("[data-testid=v3-aia-ask-director]");
      const before = await ask.evaluate((element) => getComputedStyle(element).opacity);
      await page.locator("[data-testid=v3-aia-row-director]").hover();
      await page.waitForTimeout(300);
      report(`${key}/hub-all: «Поручить» appears on hover and opens a new chat`, before === "0" && (await ask.evaluate((element) => getComputedStyle(element).opacity)) === "1" && (await ask.getAttribute("href")) === "/ai-agents/director?new=1", null);
    }
    const pending = page.locator("[data-testid=v3-aia-pending]");
    report(`${key}/hub-all: «N ждут решения» opens the busiest agent's queue`, (await pending.innerText()).replace(/\s+/gu, " ").includes("13 ждут решения") && (await pending.getAttribute("href")) === "/ai-agents/sales?tab=drafts", null);
    report(`${key}/hub-all: console clean`, errors.length === 0, errors);
    await context.close();
  }

  // 2b. «Работа агентов за 7 дней» (`?view=week`, решение Айвара 29.11.2026): возврат на старт, один h1, три итога (на компьютере —
  // колонками, на телефоне — строками одна под другой), строки работавших агентов с тремя числами, кто не работал — одной строкой;
  // ни графиков, ни таблиц.
  for (const key of ["d1280", "m390"]) {
    const { context, page, errors } = await open("hub-week", key);
    const phone = key === "m390";
    const headings = (await page.locator("h1").allInnerTexts()).map((text) => text.trim());
    report(`${key}/hub-week: the one h1 is «Работа агентов за 7 дней», the back link returns to the start`, JSON.stringify(headings) === JSON.stringify(["Работа агентов за 7 дней"]) && (await page.locator("[data-testid=v3-aia-back]").getAttribute("href")) === "/ai-agents", headings);
    const totals = await page.locator("[data-testid=v3-aia-week-totals] > div").evaluateAll((items) => items.map((item) => {
      const box = item.getBoundingClientRect();
      return [item.querySelector("dt").textContent.trim(), item.querySelector("dd").textContent.replace(/ /gu, " ").trim(), Math.round(box.top), Math.round(box.left)];
    }));
    const oneRow = new Set(totals.map((total) => total[2])).size === 1;
    const oneColumn = new Set(totals.map((total) => total[3])).size === 1;
    report(`${key}/hub-week: three totals ${phone ? "stacked" : "side by side"}`, JSON.stringify(totals.map(([label, value]) => [label, value])) === JSON.stringify([["Запусков", "68"], ["Без ошибок", "88%"], ["Расход", "16,48 $"]]) && (phone ? oneColumn && !oneRow : oneRow), totals);
    const rows = await page.locator("[data-testid^=v3-aia-week-row-]").evaluateAll((items) => items.map((item) => item.getAttribute("data-testid").slice("v3-aia-week-row-".length)));
    report(`${key}/hub-week: the agents who worked, in the start's order`, JSON.stringify(rows) === JSON.stringify(["sales", "director", "curator-cn", "curator-my"]), rows);
    const sales = page.locator("[data-testid=v3-aia-week-row-sales]");
    report(`${key}/hub-week: the row name opens the agent overview`, (await sales.locator("a[data-queue-open]").getAttribute("href")) === "/ai-agents/sales?tab=overview", null);
    const shown = (await sales.innerText()).replace(/\s+/gu, " ").trim();
    report(`${key}/hub-week: the row shows the last run and three numbers ${phone ? "in one line under the name" : "in columns"}`, shown === (phone
      ? "Продажи (Closer) 17 запусков · 2 с ошибкой · расход 4,12 $ Последний запуск сегодня, 13:10"
      : "Продажи (Closer) Последний запуск сегодня, 13:10 17 запусков 2 с ошибкой расход 4,12 $"), shown);
    if (!phone) {
      const edges = await page.locator("[data-testid^=v3-aia-week-row-]").evaluateAll((items) => items.map((item) => [...item.children]
        .filter((child) => child.tagName === "SPAN" && /\bjustify-self-end\b/u.test(child.className) && getComputedStyle(child).display !== "none")
        .map((child) => Math.round(child.getBoundingClientRect().right))));
      report(`${key}/hub-week: the numbers of every agent stand in the same three columns`, edges.length === 4 && edges[0].length === 3 && edges.every((row) => JSON.stringify(row) === JSON.stringify(edges[0])), edges);
    }
    report(`${key}/hub-week: agents without runs are one line`, (await page.locator("[data-testid=v3-aia-week-quiet]").innerText()).replace(/\s+/gu, " ").trim() === "Европа, ОАЭ, Турция Запусков за 7 дней не было", null);
    report(`${key}/hub-week: no charts, tables, field or tiles`, (await page.locator("[data-testid=v3-ai-agents] :is(table, canvas, .v3-aia-hatch), [data-testid=v3-aia-composer], [data-testid^=v3-aia-pick-]").count()) === 0, null);
    report(`${key}/hub-week: console clean`, errors.length === 0, errors);
    await context.close();
  }

  // 2c. Хаб в каждом состоянии — старт и, где им есть что сказать, «Все агенты» и «Работа за 7 дней»: честные слова; на 1440, 1280
  // и 390 нет горизонтальной прокрутки, нарушений axe и целей меньше 44 px.
  const modes = [
    ["running", "идёт работа"], ["running-staff", "идёт работа, зритель — продажник"], ["key", "ключ Claude не задан"], ["off", "ни один агент не включён"],
    ["unsynced", "включённые агенты не синхронизированы"], ["plain", "черновиков нет"], ["preview", "просмотр роли «Приёмная»"],
    ["no-runs", "за 7 дней запусков не было"], ["unavailable", "список агентов не прочитался"], ["denied", "нет доступа"], ["not-ready", "раздел готовится"],
    ["many", "все семь агентов с правилами"], ["many5", "пять агентов с правилами и «+»"], ["muted", "«Продажи» выключены"], ["cur1", "куратор одной страны"],
    ["unset", "правил нет ни у кого (администратор)"], ["unset-staff", "куратор Европы: правил у его агента нет"],
    ["no-direction", "куратор без направления"],
  ];
  const viewsOf = { running: ["start", "all"], "running-staff": ["start", "all", "week"], preview: ["start", "all", "week"], "no-runs": ["week"], unavailable: ["start", "all", "week"] };
  for (const key of ["d1440", "d1280", "m390"]) {
    for (const [mode, label] of modes) {
      for (const view of viewsOf[mode] ?? ["start"]) {
        const all = view === "all";
        const week = view === "week";
        const name = `${key}/hub${view === "start" ? "" : `-${view}`}[${label}]`;
        const { context, page, errors } = await open("hub", key, { query: `hub=${mode}${view === "start" ? "" : `&view=${view}`}` });
        const text = (await page.locator("[data-testid=v3-ai-agents]").innerText()).replace(/\s+/gu, " ");
        const tiles = await page.locator("[data-testid^=v3-aia-pick-]").count();
        const rows = await page.locator(week ? "[data-testid^=v3-aia-week-row-]" : "[data-testid^=v3-aia-row-]").count();
        const composer = await page.locator("[data-testid=v3-aia-composer]").count();
        // Состояние плитки: знак в углу (`data-sign`) и слова в подсказке; под плиткой слов больше нет.
        const sign = async (agent) => {
          const element = page.locator(`[data-testid=v3-aia-sign-${agent}]`);
          return (await element.count()) ? element.getAttribute("data-sign") : null;
        };
        const said = (agent) => page.locator(`[data-testid=v3-aia-pick-${agent}]`).getAttribute("title");
        if (mode === "running" && !all) {
          const seen = { sales: [await sign("sales"), await said("sales")], director: [await sign("director"), await said("director")] };
          report(`${name}: the tiles of the working agents carry a calm dot and say «работает» in their name`, JSON.stringify(seen) === JSON.stringify({ sales: ["working", "Продажи (Closer) — работает"], director: ["working", "Директор / Аналитик — работает"] }) && (await page.locator("[data-testid^=v3-aia-word-], [data-testid^=v3-aia-pick-] .v3-aia-bars").count()) === 0, seen);
        } else if (mode === "running") {
          report(`${name}: the rows say what the agents are doing`, text.includes("Новая заявка с сайта · начал в 16:18") || text.includes("Работает · с 16:18"), { text });
        } else if (mode === "running-staff") {
          // Агент роли один (решение владельца 30.11.2026): на старте ни ряда плиток, ни «×» — подпись «@ Продажи» в поле; в списках — одна строка.
          const only = week ? "[data-testid=v3-aia-week-row-sales]" : "[data-testid=v3-aia-row-sales]";
          const alone = all || week ? null : (await page.locator("[data-testid=v3-aia-picks], [data-testid^=v3-aia-pick-], [data-testid=v3-aia-mention-clear]").count()) === 0 && (await placeholderOf(page)) === "Поручение агенту «Продажи (Closer)»" && (await page.locator("[data-testid=v3-aia-mention]").count()) === 1;
          report(`${name}: a salesperson sees only «Продажи (Closer)»${all || week ? "" : " — a label in the field, no tiles, no «×»"}`, (all || week ? rows === 1 && (await page.locator(only).count()) === 1 : alone) && !/Директор|Куратор/u.test(text), { text });
        } else if (mode === "key") {
          report(`${name}: one line about the key, no field; the tiles stay on view as a list`, (await page.locator("[data-testid=v3-aia-key-missing]").count()) === 1 && composer === 0 && tiles === 4 && (await page.locator("button[data-testid^=v3-aia-pick-]").count()) === 0, null);
        } else if (mode === "off" || mode === "unsynced") {
          const sales = [await sign("sales"), await said("sales")];
          report(`${name}: nobody to command — no field, the line says why, the tiles say it in their names (no sign)`, composer === 0 && (await page.locator("[data-testid=v3-aia-nobody]").count()) === 1 && JSON.stringify(sales) === JSON.stringify([null, mode === "off" ? "Продажи (Closer) — выключен" : "Продажи (Closer) — нужна синхронизация"]) && (mode !== "off" || !text.includes("Авто")), { text, sales });
        } else if (mode === "plain") {
          report(`${name}: nothing waits — no «ждут решения» line, the field stays`, (await page.locator("[data-testid=v3-aia-pending]").count()) === 0 && composer === 1, null);
        } else if (mode === "preview") {
          const chip = /Глазами роли «Приёмная» · действия отключены/u.test(await page.locator("[data-testid=v3-aia-preview]").innerText());
          const what = week ? "only the curators' week, the rest in one line" : all ? "no «Поручить» and no «Написать правила»" : "only the curators, the field cannot send, no «+»";
          report(`${name}: the preview chip; ${what}`, chip && (week
            ? rows === 2 && (await page.locator("[data-testid=v3-aia-week-quiet]").innerText()).replace(/\s+/gu, " ").startsWith("Европа, ОАЭ, Турция") && !/Продажи|Директор/u.test(text)
            : all
              ? (await page.locator("[data-testid^=v3-aia-ask-], [data-testid=v3-aia-write-rules]").count()) === 0 && rows === 2
              : tiles === 2 && (await page.locator("[data-testid=v3-aia-hub-send]").isDisabled()) && (await page.locator("[data-testid=v3-aia-rules-pick]").count()) === 0), { text });
        } else if (mode === "no-runs") {
          report(`${name}: an honest «За 7 дней запусков не было.» — no zero totals, no rows`, (await page.locator("[data-testid=v3-aia-week-empty]").innerText()).includes("За 7 дней запусков не было.") && (await page.locator("[data-testid=v3-aia-week-totals], [data-testid=v3-aia-week-quiet]").count()) === 0 && rows === 0, { text });
        } else if (mode === "unavailable") {
          const retry = page.locator("[data-testid=v3-aia-unavailable] a", { hasText: "Повторить" });
          report(`${name}: the failure is a word and a retry link back to the same view`, tiles + rows === 0 && (await page.locator("[data-testid=v3-aia-unavailable]").innerText()).includes("Не удалось загрузить агентов.") && (await retry.getAttribute("href")) === (view === "start" ? "/ai-agents" : `/ai-agents?view=${view}`), null);
        } else if (mode === "denied") {
          report(`${name}: «Нет доступа к этому разделу.» without a retry`, tiles + rows === 0 && (await page.locator("[data-testid=v3-aia-unavailable]").innerText()).includes("Нет доступа к этому разделу.") && (await page.locator("[data-testid=v3-aia-unavailable] a").count()) === 0, null);
        } else if (mode === "not-ready") {
          report(`${name}: «Раздел готовится»`, tiles + rows === 0 && (await page.locator("[data-testid=v3-aia-not-ready]").innerText()).includes("Раздел готовится"), null);
        } else if (mode === "many") {
          report(`${name}: seven tiles in the row, the field for the first`, tiles === 7 && composer === 1 && (await page.locator("[data-testid=v3-aia-rules-pick]").count()) === 0, { tiles });
        } else if (mode === "many5") {
          report(`${name}: five tiles and the «+» of the two agents without rules`, tiles === 5 && composer === 1 && (await page.locator("[data-testid=v3-aia-rules-pick]").count()) === 1, { tiles });
        } else if (mode === "muted") {
          // Выключенный агент — плоская плитка пунктиром (рядом с живыми она не выглядит готовой); живые — сплошной белой рамкой.
          const look = await page.evaluate(() => Object.fromEntries(["sales", "director"].map((key) => {
            const glyph = document.querySelector(`[data-testid=v3-aia-pick-${key}] [data-glyph]`);
            const style = getComputedStyle(glyph);
            return [key, { muted: glyph.hasAttribute("data-muted"), border: style.borderTopStyle, shadow: style.boxShadow === "none" }];
          })));
          report(`${name}: the switched-off agent is a flat dashed tile, the live one is solid and lifted; the first live agent is pressed`, look.sales.muted && look.sales.border === "dashed" && look.sales.shadow && !look.director.muted && look.director.border === "solid" && !look.director.shadow && (await pressedOf(page, "director")) === "true", look);
        } else if (mode === "cur1") {
          report(`${name}: one agent of the role — a label «@ Куратор Китай» in the field, no tiles and no «×»`, tiles === 0 && composer === 1 && (await page.locator("[data-testid=v3-aia-mention-clear]").count()) === 0 && (await placeholderOf(page)) === "Поручение агенту «Куратор Китай»", { text });
        } else if (mode === "no-direction") {
          report(`${name}: no agents — the page says the direction is not set and where to set it, no assistant link`, tiles === 0 && composer === 0 && text.includes("Не указано ваше направление") && text.includes("«Сотрудники»") && (await page.locator("[data-testid^=v3-aia-gemini], [data-testid=v3-aia-assistant]").count()) === 0, { text });
        } else if (mode === "unset" || mode === "unset-staff") {
          // Тупик: вместо вопроса — «ИИ-агенты», что случилось и чей ход; ссылка «Написать правила» — только администратору.
          const headingText = (await page.locator("h1").allInnerTexts()).map((one) => one.trim());
          const link = page.locator("[data-testid=v3-aia-rules-link]");
          report(`${name}: no question — the h1 «ИИ-агенты», the words about the missing rules${mode === "unset" ? " and «Написать правила» for the administrator" : ", no link (the rules are the administrator's)"}`, JSON.stringify(headingText) === JSON.stringify(["ИИ-агенты"]) && text.includes("Для вашего направления агент ещё не настроен. Правила пишет администратор.") && composer === 0 && tiles === 0
            && !text.includes("Что поручить агентам") && !text.includes("выключены или не готовы") && (await link.count()) === (mode === "unset" ? 1 : 0) && (mode !== "unset" || (await link.getAttribute("href")) === "/ai-agents/director?tab=instructions"), { headingText, text });
        }
        const headings = await page.locator("h1").count();
        report(`${name}: one h1`, headings === 1, headings);
        report(`${name}: no horizontal scroll`, await page.evaluate((w) => document.documentElement.scrollWidth <= w + 1, VIEWPORTS[key].viewport.width), null);
        report(`${name}: targets >= 44px`, (await page.evaluate(smallTargets, ROOT_SELECTOR)).length === 0, await page.evaluate(smallTargets, ROOT_SELECTOR));
        const axe = await new AxeBuilder({ page }).include(ROOT_SELECTOR).analyze();
        report(`${name}: axe`, axe.violations.length === 0, axe.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`));
        report(`${name}: console clean`, errors.length === 0, errors);
        await context.close();
      }
    }
  }

  // 2d. Тесные окна. Планшет 1024 px: плитки и «+» в один ряд с короткими именами (имена полные — от окна 1156 px); низкое окно ноутбука
  // (1366×657, 1280×620) — даже при семи агентах в два ряда поле и «Поручить» на первом экране, без прокрутки; на обычной высоте отступы холста прежние.
  for (const mode of ["waiting", "many5"]) {
    const { context, page } = await open("hub", "d1024", { query: `hub=${mode}` });
    const row = await page.evaluate(() => {
      const picks = [...document.querySelectorAll("[data-testid^=v3-aia-pick-]")];
      const cells = [...picks, ...document.querySelectorAll("[data-testid=v3-aia-rules-pick]")];
      const shown = (cell) => [...cell.querySelectorAll("span[aria-hidden=true]")].filter((span) => getComputedStyle(span).display !== "none" && !span.hasAttribute("data-glyph") && !span.getAttribute("data-testid") && span.textContent.trim()).map((span) => span.textContent.trim()).join("");
      return { cells: cells.length, rows: new Set(cells.map((cell) => Math.round(cell.getBoundingClientRect().top))).size, names: picks.map(shown), scroll: document.documentElement.scrollWidth };
    });
    report(`d1024/hub[${mode}]: ${row.cells - 1} tiles and the «+» in one row with short names`, row.rows === 1 && row.scroll <= 1024 && row.names.every((name) => name && !name.startsWith("Куратор") && !name.includes("(")), row);
    await context.close();
  }
  {
    const { context, page } = await open("hub", "d1280");
    const margins = await page.evaluate(() => Object.fromEntries([["picks", ".v3-aia-picks"], ["field", ".v3-aia-field"], ["wait", ".v3-aia-wait"]].map(([name, selector]) => [name, getComputedStyle(document.querySelector(selector)).marginTop === "0px" ? getComputedStyle(document.querySelector(selector)).marginBottom : getComputedStyle(document.querySelector(selector)).marginTop])));
    report("d1280/hub: at a normal window height the canvas spacing stays (tiles 40px, field 32px, pill 20px)", margins.picks === "40px" && margins.field === "32px" && margins.wait === "20px", margins);
    const names = await page.evaluate(() => [...document.querySelectorAll("[data-testid^=v3-aia-pick-]")].map((cell) => [...cell.querySelectorAll("span[aria-hidden=true]")].filter((span) => getComputedStyle(span).display !== "none" && !span.hasAttribute("data-glyph") && !span.getAttribute("data-testid") && span.textContent.trim()).map((span) => span.textContent.trim()).join("")));
    report("d1280/hub: from a 1156px window the tile names are full", JSON.stringify(names) === JSON.stringify(["Продажи (Closer)", "Директор / Аналитик", "Куратор Китай", "Куратор Малайзия"]), names);
    await context.close();
  }
  for (const key of ["l1366x657", "l1280x620"]) {
    for (const mode of ["waiting", "many"]) {
      const { context, page } = await open("hub", key, { query: `hub=${mode}` });
      const fit = await page.evaluate(() => ({ sendBottom: Math.round(document.querySelector("[data-testid=v3-aia-hub-send]").getBoundingClientRect().bottom), height: window.innerHeight, picks: getComputedStyle(document.querySelector(".v3-aia-picks")).marginTop }));
      report(`${key}/hub[${mode}]: the field and «Поручить» are inside the window without scrolling (${fit.sendBottom} ≤ ${fit.height})`, fit.sendBottom <= fit.height && fit.picks === "20px", fit);
      await context.close();
    }
  }
  // «Поручить» в строке «Всех агентов»: скрыта в покое, видна под курсором, при фокусе внутри строки и на любом устройстве с касанием.
  {
    const { context, page } = await open("hub-all", "d1280");
    const opacity = () => page.locator("[data-testid=v3-aia-ask-director]").evaluate((element) => getComputedStyle(element).opacity);
    const rest = await opacity();
    await page.locator("[data-testid=v3-aia-row-director] a[data-queue-open]").focus();
    await page.waitForTimeout(250);
    report("d1280/hub-all: «Поручить» is hidden at rest and shows when the row has the focus", rest === "0" && (await opacity()) === "1", { rest, focused: await opacity() });
    await context.close();
    const touch = await open("hub-all", "d1280", { context: { hasTouch: true } });
    report("d1280/hub-all: on a device with touch «Поручить» is always visible", (await touch.page.locator("[data-testid=v3-aia-ask-director]").evaluate((element) => getComputedStyle(element).opacity)) === "1", null);
    await touch.context.close();
  }

  // 3. «История работы»: строка → панель запуска → Esc; с клавиатуры — кнопка «Открыть: …» в строке, фокус на название панели и назад.
  for (const key of ["d1280", "m390"]) {
    const { context, page, errors } = await open("runs", key);
    // Строка не берёт фокус сама; у каждого фокусируемого элемента в ней есть роль и имя (дерево доступности, не только axe).
    if (key === "d1280") {
      const { problems, rows, controls } = await rowA11yProblems(page);
      report(`${key}/runs: rows are not tab stops and every focusable element in them has a role and a name`, problems.length === 0 && rows > 1 && controls > 0, { problems, rows, controls });
    }
    const opener = key === "d1280" ? page.getByRole("button", { name: /^Открыть: / }).first() : page.locator("[data-slot=data-table-cards] > li > button").first();
    report(`${key}/runs: the open control is a button named «Открыть: <поручение>»`, /^Открыть: .{3,}/u.test((await opener.getAttribute("aria-label")) ?? ""), await opener.getAttribute("aria-label"));
    // Мышь: нажатие на ячейку строки открывает панель (удобство, не единственный путь).
    if (key === "d1280") await page.getByRole("row").nth(1).locator("td").nth(1).click(); else await opener.click({ position: { x: 8, y: 8 } });
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    await expectOverlay(page, `${key}/runs: run sheet`, "[data-slot=sheet-content]");
    await shot(page, `agents-runsheet-${key}`);
    report(`${key}/runs: sheet links to the full run`, (await dialog.getByRole("link", { name: "Хроника и действия агента" }).getAttribute("href")) === "/ai-agents/director?tab=runs&run=11111111-1111-4111-8111-000000000001", null);
    report(`${key}/runs: own command can be reopened in chat and copied`, (await dialog.getByRole("link", { name: "Открыть в чате" }).count()) === 1 && (await dialog.getByRole("button", { name: "Скопировать итог" }).count()) === 1, null);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await page.waitForTimeout(80); // Radix возвращает фокус отложенным вызовом
    // Мышь по ячейке открыла панель: после Esc фокус — на кнопке «Открыть» этой строки, а не на области таблицы с рамкой вокруг неё.
    if (key === "d1280") {
      const back = await page.evaluate(() => ({ role: document.activeElement?.getAttribute("role"), row: document.activeElement?.hasAttribute("data-row-open") }));
      report(`${key}/runs: focus returns to the clicked row's open button after a mouse open + Esc (not the table region)`, back.row === true && back.role !== "region" && (await opener.evaluate((element) => element === document.activeElement)), back);
    }
    // Клавиатура: Enter на кнопке открывает панель, фокус — на её названии (не на рамке вокруг всего тела), Esc возвращает его на кнопку.
    await opener.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    report(`${key}/runs: Tab reaches the open button`, await opener.evaluate((element) => element === document.activeElement), await page.evaluate(() => document.activeElement && document.activeElement.tagName));
    await shot(page, `agents-runs-keyboard-${key}`);
    await page.keyboard.press("Enter");
    await dialog.waitFor();
    await shot(page, `agents-runsheet-keyboard-${key}`);
    const landed = await page.evaluate(() => ({ tag: document.activeElement?.tagName, slot: document.activeElement?.getAttribute("data-slot"), region: document.activeElement?.getAttribute("role") }));
    report(`${key}/runs: opening from the keyboard puts focus on the sheet title, not the scroll region`, landed.slot === "sheet-title" && landed.region !== "region", landed);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await page.waitForTimeout(80); // Radix возвращает фокус на следующем такте: без паузы эта проверка на телефоне падала в 2 из 3 прогонов
    report(`${key}/runs: focus returns to the ${key === "d1280" ? "open button" : "card button"} after Esc`, await opener.evaluate((element) => element === document.activeElement), await page.evaluate(() => document.activeElement && document.activeElement.tagName));
    // Shift+Tab с названия панели запуска идёт на последний управляемый элемент панели, а не застревает на названии.
    await opener.focus();
    await page.keyboard.press("Enter");
    await dialog.waitFor();
    await page.keyboard.press("Shift+Tab");
    const wrapped = await page.evaluate(() => {
      const panel = document.querySelector("[role=dialog]");
      const visible = (element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
      const stops = [...panel.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter(visible);
      return { inside: panel.contains(document.activeElement), last: stops.at(-1) === document.activeElement, title: document.activeElement?.getAttribute("data-slot") === "sheet-title", stops: stops.length };
    });
    report(`${key}/runs: Shift+Tab from the run sheet title goes to its last control`, wrapped.inside && wrapped.last && !wrapped.title, wrapped);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await page.waitForTimeout(80);
    await page.getByPlaceholder("Поиск по поручениям").fill("Малайзии");
    report(`${key}/runs: search narrows the list`, (await page.locator(key === "d1280" ? "tbody tr" : "[data-slot=data-table-cards] > li").count()) === 1, null);
    report(`${key}/runs: console clean`, errors.length === 0, errors);
    await context.close();
  }

  // 3a. Меню «Колонки» называет включённой только ту колонку, которая на экране есть. «Кто запустил» (`meta.wide`) рисуется, когда
  // блок таблицы шире 64rem (1280: блок 972 px — колонки нет и в меню её нет; 1440: 1132 px — есть, и меню её действительно скрывает).
  for (const key of ["d1280", "d1440"]) {
    const { context, page, errors } = await open("runs", key);
    const table = page.locator("[data-slot=data-table]");
    const headers = async () => (await table.locator("thead th:visible").allInnerTexts()).map((text) => text.trim()).filter(Boolean);
    const block = await table.evaluate((element) => Math.round(element.getBoundingClientRect().width));
    const shown = await headers();
    await table.getByRole("button", { name: "Колонки" }).click();
    const items = await page.getByRole("menuitemcheckbox").evaluateAll((elements) => elements.map((element) => [element.textContent.trim(), element.getAttribute("aria-checked")]));
    const lies = items.filter(([name, checked]) => checked === "true" && !shown.includes(name));
    report(`${key}/runs: every ticked item of the «Колонки» menu is a column that is on screen`, lies.length === 0 && items.length > 0, { block, shown, items, lies });
    const wide = key === "d1440";
    report(`${key}/runs: «Кто запустил» ${wide ? "is shown and listed" : "is hidden and not listed"} at a table block of ${block}px`, shown.includes("Кто запустил") === wide && items.some(([name]) => name === "Кто запустил") === wide, { block, shown, items });
    if (wide) {
      await page.getByRole("menuitemcheckbox", { name: "Кто запустил" }).click();
      report(`${key}/runs: unticking «Кто запустил» hides the column`, !(await headers()).includes("Кто запустил"), await headers());
      await page.getByRole("menuitemcheckbox", { name: "Кто запустил" }).click();
      report(`${key}/runs: ticking it brings the column back`, (await headers()).includes("Кто запустил"), await headers());
    }
    report(`${key}/runs: column menu console clean`, errors.length === 0, errors);
    await context.close();
  }

  // 3b. «Последние 30 и есть ещё»: один листатель («Показать ещё»), без «1–25 из 30», поиск назван поиском среди показанных.
  for (const key of ["d1280", "m390"]) {
    const { context, page, errors } = await open("runs-more", key);
    const rows = await page.locator(key === "d1280" ? "tbody tr" : "[data-slot=data-table-cards] > li").count();
    report(`${key}/runs-more: all 30 loaded runs are listed, no second pager`, rows === 30 && (await page.locator("[data-slot=data-table-pagination]").count()) === 0 && !/\d+–\d+ из \d+/u.test(await page.locator("[data-testid=v3-aia-runs]").innerText()), rows);
    const more = page.locator("[data-testid=v3-aia-runs-more]");
    report(`${key}/runs-more: «Показать ещё» and the honest «последние 30»`, (await more.getByRole("link", { name: "Показать ещё" }).getAttribute("href")) === "/ai-agents/director?tab=runs&limit=60" && /Показаны последние 30 запусков/u.test(await more.innerText()), await more.innerText());
    report(`${key}/runs-more: search says it covers the shown runs only`, (await page.getByPlaceholder("Поиск среди показанных").count()) === 1 && (await page.getByPlaceholder("Поиск по поручениям").count()) === 0, null);
    report(`${key}/runs-more: console clean`, errors.length === 0, errors);
    await context.close();
  }

  // 4. Запуск целиком: ошибочное действие первым, «Показать переписку» зовёт то же действие, «Технические данные» в панели.
  {
    const { context, page, errors } = await open("run", "d1280");
    const first = page.locator("[data-testid=v3-aia-run-detail] tbody tr").first();
    report("d1280/run: failed action first", /ошибка/u.test(await first.innerText()), await first.innerText());
    await page.getByRole("button", { name: "Показать переписку" }).click();
    await page.locator("[data-testid=v3-aia-timeline]").waitFor();
    report("d1280/run: transcript loads through the existing action", (await page.evaluate(() => window.__harness.calls.filter((call) => call.name === "transcript").length)) === 1, null);
    await page.getByRole("button", { name: "Технические данные" }).click();
    const sheet = page.getByRole("dialog");
    await sheet.waitFor();
    report("d1280/run: technical data in a sheet", /claude-sonnet-5-5/u.test(await sheet.innerText()), null);
    await page.keyboard.press("Escape");
    report("d1280/run: console clean", errors.length === 0, errors);
    await context.close();
  }

  // 5. «На одобрение»: строка → панель с карточкой черновика; «Одобрить и отправить» зовёт decide; правка при закрытии спрашивает.
  for (const key of ["d1280", "m390"]) {
    let answer = "dismiss";
    const asked = [];
    const { context, page, errors } = await open("drafts", key, { dialogs: (dialog) => { asked.push(dialog.message()); return answer === "dismiss" ? dialog.dismiss() : dialog.accept(); } });
    // Риск виден в строке, не открывая её: черновик остался в очереди после неудачной отправки; срок близок. Здоровый — без строк.
    const list = page.locator(key === "d1280" ? "tbody tr" : "[data-slot=data-table-cards] > li");
    report(`${key}/drafts: only pending drafts under «Ждут решения»`, (await list.count()) === 3, await list.count());
    if (key === "d1280") {
      const { problems, rows, controls } = await rowA11yProblems(page);
      report(`${key}/drafts: rows are not tab stops and every focusable element in them has a role and a name`, problems.length === 0 && rows > 1 && controls >= 3, { problems, rows, controls });
    }
    // «Ещё N у других агентов»: число старта считает всех агентов роли, поэтому остальные очереди названы ссылками внизу, как было на главной `main`.
    const elsewhere = page.locator("[data-testid=v3-aia-drafts-elsewhere]");
    report(`${key}/drafts: «Ещё N у других агентов» names the other agents with links to their queues`, (await elsewhere.innerText()).replace(/\s+/gu, " ") === "Ещё 10 черновиков у других агентов: Продажи (Closer) · 7 Куратор Малайзия · 3"
      && JSON.stringify(await elsewhere.locator("a").evaluateAll((links) => links.map((link) => link.getAttribute("href")))) === JSON.stringify(["/ai-agents/sales?tab=drafts", "/ai-agents/curator-my?tab=drafts"]), await elsewhere.innerText());
    report(`${key}/drafts: failed-send note sits in the row`, /Остаётся в очереди: WhatsApp сейчас не подключён/u.test(await list.nth(1).innerText()) && (await list.nth(0).locator("[data-testid=v3-aia-draft-note]").count()) === 0, await list.nth(1).innerText());
    report(`${key}/drafts: «действует до» sits in the row of a draft that expires within a day`, /действует до/u.test(await list.nth(2).innerText()) && (await list.nth(0).locator("[data-testid=v3-aia-draft-expires]").count()) === 0, null);
    if (key === "m390") {
      const titleBox = await page.evaluate(() => { const title = document.querySelector("[data-slot=data-table-cards] > li span.t-item"); const box = title.getBoundingClientRect(); const preview = title.querySelector("span.line-clamp-2"); return { align: getComputedStyle(preview).textAlign, text: preview.textContent.slice(0, 24), left: Math.round(preview.getBoundingClientRect().left - box.left) }; });
      report("m390/drafts: the reply preview is the card's left-aligned second line", /^(left|start)$/u.test(titleBox.align) && titleBox.left <= 1 && /Здравствуйте/u.test(titleBox.text), titleBox);
    }
    const opener = key === "d1280" ? page.getByRole("row").nth(2) : page.locator("[data-slot=data-table-cards] > li > button").nth(1);
    if (key === "d1280") await opener.locator("td").nth(1).click(); else await opener.click({ position: { x: 8, y: 8 } });
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    await expectOverlay(page, `${key}/drafts: draft sheet`, "[data-slot=sheet-content]");
    const bare = await dialog.evaluate((element) => { const article = element.querySelector("[data-testid=v3-aia-draft]"); return { border: getComputedStyle(article).borderTopWidth, h3: article.querySelectorAll("h3").length, title: element.querySelectorAll("[data-slot=sheet-title]").length }; });
    report(`${key}/drafts: the sheet holds the draft body, not a second card with a repeated header`, bare.border === "0px" && bare.h3 === 0 && bare.title === 1, bare);
    report(`${key}/drafts: the failed-send hint stays in the sheet before approving`, /Подключите WhatsApp/u.test(await dialog.innerText()) && (await dialog.getByRole("link", { name: "Открыть чат" }).count()) === 1, null);
    await shot(page, `agents-draftsheet-${key}`);
    const field = dialog.getByRole("textbox", { name: "Ответ агента" });
    await field.fill(`${await field.inputValue()} Правка.`);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    report(`${key}/drafts: closing with an edit asks, «Cancel» keeps the sheet`, asked.length === 1 && /несохранённые/u.test(asked[0]) && (await dialog.count()) === 1, asked);
    answer = "accept";
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    report(`${key}/drafts: «OK» closes the sheet`, asked.length === 2, asked);
    if (key === "d1280") await opener.locator("td").nth(1).click(); else await opener.click({ position: { x: 8, y: 8 } });
    await dialog.waitFor();
    await dialog.getByRole("button", { name: "Одобрить и отправить" }).click();
    await dialog.getByText("Отправлено клиенту.").waitFor();
    const decide = (await calls(page)).find((call) => call.name === "decide");
    report(`${key}/drafts: approve calls decide with the draft id`, Boolean(decide) && decide.fields.draft_id === "dr-2" && decide.fields.decision === "approve" && decide.fields.edited_text === "", decide);
    report(`${key}/drafts: result stays in the sheet after the decision`, (await dialog.getByText("Отправлено клиенту.").count()) === 1, null);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    report(`${key}/drafts: no second prompt after the decision`, asked.length === 2, asked);
    report(`${key}/drafts: console clean`, errors.length === 0, errors);
    await context.close();
  }

  // 5b. Wazzup (WhatsApp только на чтение): строка и панель черновика с receive_only; «Скопировать текст» копирует ровно то, что на экране, и
  // не принимает решения; «Одобрить и отправить» остаётся вторичной кнопкой.
  for (const key of ["d1280", "m390"]) {
    const asked = [];
    const { context, page, errors } = await open("drafts-wazzup", key, { dialogs: (dialog) => { asked.push(dialog.message()); return dialog.accept(); } });
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const list = page.locator(key === "d1280" ? "tbody tr" : "[data-slot=data-table-cards] > li");
    const NO_LINE = /Только чтение|amoCRM/u;
    const rowTexts = [await list.nth(0).innerText(), await list.nth(1).innerText(), await list.nth(2).innerText()];
    report(`${key}/drafts-wazzup: both WhatsApp rows wait for a decision with no read-only caption`, rowTexts.slice(0, 2).every((text) => /Ждёт решения/u.test(text) && !NO_LINE.test(text) && !/Остаётся в очереди/u.test(text)), rowTexts);
    if (key === "d1280") await page.getByRole("row").nth(1).locator("td").nth(1).click(); else await page.locator("[data-slot=data-table-cards] > li > button").nth(0).click({ position: { x: 8, y: 8 } });
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    await expectOverlay(page, `${key}/drafts-wazzup: draft sheet`, "[data-slot=sheet-content]");
    const sheetText = await dialog.innerText();
    report(`${key}/drafts-wazzup: the sheet has no read-only caption and no connection hint`, !NO_LINE.test(sheetText) && !/Подключите WhatsApp|Остаётся в очереди/u.test(sheetText), sheetText);
    const copy = dialog.getByRole("button", { name: "Скопировать текст" });
    const approve = dialog.getByRole("button", { name: "Одобрить и отправить" });
    const sizes = { copy: Math.round((await copy.boundingBox()).height), approve: Math.round((await approve.boundingBox()).height) };
    report(`${key}/drafts-wazzup: copy comes first, approve and discard stay, targets >= 44px`, (await copy.count()) === 1 && (await approve.count()) === 1 && (await dialog.getByRole("button", { name: "Отклонить" }).count()) === 1 && (await copy.boundingBox()).x <= (await approve.boundingBox()).x && sizes.copy >= 44 && sizes.approve >= 44, sizes);
    const emphasis = await dialog.evaluate((element) => { const bg = (id) => getComputedStyle(element.querySelector(`[data-testid=${id}]`)).backgroundColor; return { copy: bg("v3-aia-copy-text"), approve: bg("v3-aia-approve") }; });
    report(`${key}/drafts-wazzup: copy is the main action, approve the secondary one`, emphasis.copy !== emphasis.approve, emphasis);
    const axe = await new AxeBuilder({ page }).include("[data-slot=sheet-content]").analyze();
    report(`${key}/drafts-wazzup: axe on the sheet`, axe.violations.length === 0, axe.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`));
    await shot(page, `agents-draftsheet-wazzup-${key}`);
    const field = dialog.getByRole("textbox", { name: "Ответ агента" });
    const shown = await field.inputValue();
    await copy.click();
    await dialog.getByText("Скопировано", { exact: true }).first().waitFor();
    report(`${key}/drafts-wazzup: copy puts exactly the shown text on the clipboard and says so`, (await page.evaluate(() => navigator.clipboard.readText())) === shown.trim() && (await dialog.locator("[role=status]").innerText()) === "Скопировано", shown);
    await field.fill(`${shown} Правка.`);
    await copy.click();
    await dialog.getByText("Скопировано", { exact: true }).first().waitFor();
    report(`${key}/drafts-wazzup: after an edit it copies the edited text`, (await page.evaluate(() => navigator.clipboard.readText())) === `${shown} Правка.`.trim(), null);
    report(`${key}/drafts-wazzup: copying decides nothing`, !(await calls(page)).some((call) => call.name === "decide"), await calls(page));
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    report(`${key}/drafts-wazzup: closing with an edit still asks`, asked.length === 1 && /несохранённые/u.test(asked[0]), asked);
    report(`${key}/drafts-wazzup: console clean`, errors.length === 0, errors);
    await context.close();
  }

  // 6. «Включён» и «Авто» в шапке: те же поля, что у прежних переключателей.
  {
    const { context, page, errors } = await open("overview", "d1280");
    await page.getByRole("switch", { name: "Авто" }).click();
    const group = page.getByRole("group", { name: /Агент начнёт сам писать/u });
    await group.waitFor();
    report("d1280/switches: «Авто» asks before turning on", (await calls(page)).length === 0 && (await group.getByRole("button", { name: "Включить Авто" }).count()) === 1, null);
    await group.getByRole("button", { name: "Включить Авто" }).click();
    await page.waitForFunction(() => window.__harness.calls.some((call) => call.name === "update"));
    const auto = (await calls(page)).find((call) => call.name === "update");
    report("d1280/switches: «Авто» sends the same patch and version", auto.fields.patch === '{"autoSend":true}' && auto.fields.expected_version === "12" && auto.fields.key === "director", auto);
    await page.getByRole("switch", { name: "Включён" }).click();
    await page.waitForFunction(() => window.__harness.calls.filter((call) => call.name === "update").length === 2);
    report("d1280/switches: «Включён» sends {enabled:false}", (await calls(page)).filter((call) => call.name === "update")[1].fields.patch === '{"enabled":false}', null);
    report("d1280/overview: the tools button carries no bare number", (await page.getByRole("button", { name: "Что делает агент", exact: true }).count()) === 1, null);
    // Заперто — выглядит запертым: бледная дорожка и курсор «нельзя» (`aria-disabled` у переключателя набора), включённый — серой дорожкой.
    // Запись ещё идёт: переключатель в этот миг сам `aria-disabled` — ждём конца, чтобы «живой» вид был живым. «Авто» у выключенного
    // агента гаснет и заперт по-настоящему (#1620): его конца не ждём — он и «живой» уже заперт.
    await page.waitForFunction(() => !document.querySelector("[data-testid=v3-aia-switch-enabled]").hasAttribute("aria-disabled"));
    const locked = await page.evaluate(() => {
      const probe = (variable) => { const node = document.createElement("div"); node.style.background = `var(${variable})`; document.querySelector(".v3-world").append(node); const color = getComputedStyle(node).backgroundColor; node.remove(); return color; };
      const read = (testId) => {
        const node = document.querySelector(`[data-testid=${testId}]`);
        node.style.transition = "none";
        const live = { bg: getComputedStyle(node).backgroundColor, cursor: getComputedStyle(node).cursor };
        node.setAttribute("aria-disabled", "true");
        const after = getComputedStyle(node);
        const out = { checked: node.getAttribute("aria-checked"), live, locked: { bg: after.backgroundColor, cursor: after.cursor, border: after.borderTopColor } };
        node.removeAttribute("aria-disabled");
        node.style.transition = "";
        return out;
      };
      return { enabled: read("v3-aia-switch-enabled"), auto: read("v3-aia-switch-auto"), surface2: probe("--surface-2"), text3: probe("--text-3"), border: probe("--border") };
    });
    report("d1280/switches: aria-disabled switch looks locked (pale track, not-allowed cursor); «Авто» of a switched-off agent is off and locked", locked.enabled.checked === "false" && locked.enabled.locked.cursor === "not-allowed" && locked.enabled.live.cursor !== "not-allowed" && locked.enabled.locked.border === locked.border && locked.enabled.locked.bg === locked.surface2 && locked.auto.checked === "false" && locked.auto.live.cursor === "not-allowed" && locked.auto.live.bg === locked.surface2, locked);
    await page.getByRole("button", { name: "Что делает агент" }).click();
    const tools = page.getByRole("dialog");
    await tools.waitFor();
    report("d1280/overview: tools in a sheet", /Отчёт продаж/u.test(await tools.innerText()), null);
    await page.keyboard.press("Escape");
    report("d1280/switches: console clean", errors.length === 0, errors);
    await context.close();
  }

  // 7. «Настройки»: группы карточек, один патч из изменённых полей, синхронизация, платный запуск по расписанию.
  for (const key of ["d1280", "m390"]) {
    const { context, page, errors } = await open("settings", key);
    const save = page.getByRole("button", { name: "Сохранить настройки" });
    report(`${key}/settings: no save bar until something changes`, (await save.count()) === 0, null);
    await page.locator("#aia-model").click();
    await page.getByRole("listbox").waitFor();
    await expectOverlay(page, `${key}/settings: select list`, "[data-slot=select-content]");
    await page.getByRole("option", { name: "Claude Opus 5.5" }).click();
    await page.locator("#aia-budget").fill("7");
    report(`${key}/settings: save bar sticks once there is a change`, await page.evaluate(() => getComputedStyle(document.querySelector("[data-testid=v3-aia-settings-save]").parentElement).position === "sticky"), null);
    await shot(page, `agents-settings-dirty-${key}`);
    await save.click();
    await page.waitForFunction(() => window.__harness.calls.some((call) => call.name === "update"));
    const update = (await calls(page)).find((call) => call.name === "update");
    report(`${key}/settings: one patch with only the changed fields`, JSON.stringify(JSON.parse(update.fields.patch)) === JSON.stringify({ model: "claude-opus-5-5", runBudgetUsd: 7 }) && update.fields.expected_version === "12", update);
    await page.locator("#aia-budget").fill("abc");
    report(`${key}/settings: invalid budget is named and blocks saving`, (await page.getByText("Потолок расхода — число от 0 до 100 долларов.").count()) === 1 && (await save.isDisabled()), null);
    await page.locator("#aia-budget").fill("5");
    await page.getByRole("button", { name: "Запустить по расписанию сейчас" }).click();
    await page.getByRole("group", { name: "Подтверждение запуска" }).waitFor();
    await page.getByRole("button", { name: "Запустить", exact: true }).click();
    await page.waitForFunction(() => window.__harness.calls.some((call) => call.name === "start"));
    const start = (await calls(page)).find((call) => call.name === "start");
    report(`${key}/settings: paid scheduled run asks first and starts without send authority`, start.fields.send_authority === "0" && start.fields.key === "director" && start.fields.text.length > 20, start);
    await page.getByRole("button", { name: "Синхронизировать с Claude" }).click();
    await page.waitForFunction(() => window.__harness.calls.some((call) => call.name === "sync"));
    report(`${key}/settings: sync calls the existing action`, (await calls(page)).find((call) => call.name === "sync").fields.rotate_token === "0", null);
    report(`${key}/settings: one «Технические данные» button and no separate empty «Агент в Claude» card`, (await page.getByRole("button", { name: "Технические данные" }).count()) === 1 && (await page.getByRole("heading", { name: "Агент в Claude" }).count()) === 0, null);
    await page.getByRole("button", { name: "Технические данные" }).click();
    const tech = page.getByRole("dialog");
    await tech.waitFor();
    await tech.getByRole("button", { name: "Обновить токен" }).click();
    await tech.getByRole("button", { name: "Обновить токен" }).last().click();
    await page.waitForFunction(() => window.__harness.calls.some((call) => call.name === "sync" && call.fields.rotate_token === "1"));
    report(`${key}/settings: token rotation asks and sends rotate_token=1`, true, null);
    // ID агента в Claude правится здесь же, в панели: неверный — называется, верный поднимает «Сохранить» и уходит тем же патчем.
    const idInput = tech.locator("#aia-claude-id");
    report(`${key}/settings: the Claude ID field lives in the sheet with the saved value`, (await idInput.inputValue()) === "agent_01AbCdEfGh", null);
    await idInput.fill("abc");
    report(`${key}/settings: a wrong Claude ID is named in the sheet`, /ID агента в Claude начинается с «agent_»/u.test(await tech.innerText()), null);
    await idInput.fill("agent_01NewAgentXyz1");
    await page.keyboard.press("Escape");
    await tech.waitFor({ state: "detached" });
    await save.click();
    await page.waitForFunction(() => window.__harness.calls.filter((call) => call.name === "update").length >= 2);
    const idUpdate = (await calls(page)).filter((call) => call.name === "update").at(-1);
    report(`${key}/settings: the Claude ID goes out in the same patch`, JSON.parse(idUpdate.fields.patch).claudeAgentId === "agent_01NewAgentXyz1", idUpdate);
    report(`${key}/settings: console clean`, errors.length === 0, errors);
    await context.close();
  }

  // 8. «Правила агента»: сохранение зовёт то же действие; панель стандартных правил не нужна, пока правила стандартные.
  {
    const { context, page, errors } = await open("instructions", "d1280");
    const field = page.locator("#aia-instr-text-director");
    const save = page.getByRole("button", { name: "Сохранить", exact: true });
    // Правила открываются «Просмотром» (13.11.2026): размеченный текст без кнопки «Сохранить»; правка — во вкладке «Править».
    report("d1280/rules: opens on the rendered view without a save button", (await page.getByTestId("v3-aia-instructions-view").count()) === 1 && (await save.count()) === 0, null);
    await page.getByRole("tab", { name: "Править" }).click();
    report("d1280/rules: save is off until the text changes", await save.isDisabled(), null);
    report("d1280/rules: default text sheet is hidden while rules are the defaults", (await page.getByRole("button", { name: "Стандартные правила" }).count()) === 0 && (await page.getByRole("button", { name: "Общие правила EVO" }).count()) === 0, null);
    report("d1280/rules: the one field holds the whole prompt, shared rules included", /^# Общие правила агентов EVO/u.test(await field.inputValue()) && /# Роль: /u.test(await field.inputValue()), null);
    // Набор в конце длинного текста, как руками: поле растёт, и строка не должна уходить под прилипшую «Сохранить».
    await field.evaluate((node) => { node.focus({ preventScroll: true }); node.setSelectionRange(node.value.length, node.value.length); });
    for (let line = 0; line < 4; line += 1) await page.keyboard.press("Enter");
    await page.keyboard.type("Новое правило.");
    const room = await field.evaluate((node) => {
      const bar = document.querySelector("[data-testid=v3-aia-instructions-save]").parentElement.getBoundingClientRect();
      const style = getComputedStyle(node);
      return Math.round(bar.top - (node.getBoundingClientRect().bottom - parseFloat(style.paddingBottom) - parseFloat(style.borderBottomWidth)));
    });
    report("d1280/rules: lines typed at the end stay above the sticky «Сохранить»", room >= 0, room);
    await save.click();
    await page.waitForFunction(() => window.__harness.calls.some((call) => call.name === "saveInstructions"));
    const saved = (await calls(page)).find((call) => call.name === "saveInstructions");
    report("d1280/rules: save calls the existing action with mode=save and the version", saved.fields.mode === "save" && saved.fields.expected_version === "12" && /Новое правило\./u.test(saved.fields.text), saved.fields.mode);
    report("d1280/rules: console clean", errors.length === 0, errors);
    await context.close();
  }

  // 9. «Чат» на весь экран (холст «Чат C v2»): прежнее поведение разговора (восстановление, отправка в тот же разговор), панель с агентом
  // и разговорами, шапка с названием и «⋯», черновик в ответе; меню CRM спрятано (на телефоне — строка логотипа и панель вкладок); лист «Разговоры».
  for (const key of ["d1440", "m390"]) {
    const { context, page, errors } = await open("chat", key);
    const shown = (selector) => page.evaluate((css) => { const element = document.querySelector(css); return Boolean(element) && getComputedStyle(element).display !== "none"; }, selector);
    report(`${key}/chat: one h1 — the conversation title`, (await page.locator("h1").count()) === 1 && (await page.locator("h1").innerText()) === "Подготовь недельный отчёт за прошлую неделю", null);
    report(`${key}/chat: resumed conversation shows the answer`, (await page.getByText("Готово: ").count()) >= 1 && (await page.locator("[data-testid=v3-aia-timeline]").count()) === 1, null);
    report(`${key}/chat: the conversation's draft sits in the agent's answer`, (await page.locator("[data-testid=v3-aia-timeline] [data-testid=v3-aia-draft]").count()) === 1, null);
    report(`${key}/chat: no page header switches, tabs or mascots`, (await page.locator("main [role=switch], main [data-testid=v3-aia-tabs], main img").count()) === 0, null);
    if (key === "d1440") {
      report("d1440/chat: full screen — the CRM side menu is hidden", !(await shown("[data-shell-menu]")), null);
      report("d1440/chat: the panel leads back to the hub", (await page.getByTestId("v3-aia-chat-back").getAttribute("href")) === "/ai-agents" && (await shown("[data-testid=v3-aia-sidebar]")), null);
      await page.getByTestId("v3-aia-agent-switch").click();
      await page.getByRole("menu").waitFor();
      report("d1440/chat: the agent switcher lists the role's agents, the current one marked", (await page.locator("[role=menu] a[aria-current=page]").getAttribute("href")) === "/ai-agents/director" && (await page.locator("[role=menu] [role=menuitem]").count()) === 4, null);
      await expectOverlay(page, "d1440/chat agent switcher", "[role=menu]");
      await page.keyboard.press("Escape");
      await page.getByTestId("v3-aia-more").click();
      await page.getByRole("menu").waitFor();
      report("d1440/chat: «⋯» opens the agent page (Обзор)", (await page.getByRole("menuitem", { name: "Страница агента" }).getAttribute("href")) === "/ai-agents/director?tab=overview", null);
      await page.keyboard.press("Escape");
    } else {
      report("m390/chat: full screen — no logo row and no tab bar", !(await shown("[data-testid=v3-shell-topbar]")) && !(await shown("[data-testid=v3-shell-tabbar]")), null);
      await page.getByTestId("v3-aia-conversations-open").click();
      await page.getByTestId("v3-aia-conversations-sheet").waitFor();
      report("m390/chat: conversations sheet opens", (await page.locator("[data-testid=v3-aia-conversations-sheet] [data-testid=v3-aia-conversation-item]").count()) >= 1, null);
      await expectOverlay(page, "m390/chat conversations sheet", "[data-testid=v3-aia-conversations-sheet]");
      await page.keyboard.press("Escape");
      await page.getByTestId("v3-aia-conversations-sheet").waitFor({ state: "detached" });
    }
    await page.getByTestId("v3-aia-input").fill("Проверка связи");
    if (key === "d1440") await page.keyboard.press("Enter"); else await page.getByTestId("v3-aia-send").click();
    await page.waitForFunction(() => window.__harness.calls.some((call) => call.name === "followUp" || call.name === "start"));
    const sent = (await calls(page)).find((call) => call.name === "followUp" || call.name === "start");
    report(`${key}/chat: send goes through the existing follow-up action`, sent.name === "followUp" && sent.fields.text === "Проверка связи", sent);
    report(`${key}/chat: console clean`, errors.length === 0, errors);
    await context.close();
  }

  // 9b. Фокус не теряется. Пустой чат на компьютере открывается с курсором в поле (на телефоне — нет, клавиатуру открывает нажатие); открытый
  // разговор фокус не забирает; «Остановить» с клавиатуры возвращает курсор в поле, когда агент закончил, а мышью — не отнимает; решение по
  // черновику с клавиатуры оставляет фокус на «живой» строке результата («Отправлено», role=status), а не на <body>.
  {
    const where = (page) => page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? document.activeElement?.tagName);
    for (const [key, fresh, expected] of [["d1440", "fresh=1", true], ["m390", "fresh=1", false], ["d1440", "", false]]) {
      const { context, page } = await open("chat", key, { query: fresh });
      const at = await where(page);
      report(`${key}/chat: ${fresh ? "an empty chat" : "an opened conversation"} ${expected ? "opens with the caret in the field" : "does not take the focus"}`, (at === "v3-aia-input") === expected, at);
      await context.close();
    }
    for (const how of ["keyboard", "mouse"]) {
      const { context, page } = await open("chat", "d1440", { query: "poll=working" });
      const stop = page.locator("[data-testid=v3-aia-stop]");
      await stop.waitFor();
      if (how === "keyboard") {
        await stop.focus();
        await page.keyboard.press("Enter");
      } else {
        await stop.click();
      }
      await page.waitForFunction(() => !document.querySelector("[data-testid=v3-aia-stop]"), null, { timeout: 5000 });
      await page.waitForTimeout(150);
      const at = await where(page);
      report(`d1440/chat: after «Остановить» ${how === "keyboard" ? "from the keyboard the caret is back in the field" : "by mouse the focus is not taken"}`, (at === "v3-aia-input") === (how === "keyboard"), at);
      await context.close();
    }
    {
      const { context, page } = await open("chat", "d1440");
      // Первый опрос заменяет заготовку ленты настоящей хроникой и пересоздаёт карточки: решаем уже в устоявшейся ленте.
      await page.waitForFunction(() => window.__harness.calls.some((call) => call.name === "poll"));
      await page.waitForTimeout(300);
      await page.locator("[data-testid=v3-aia-approve]").first().focus();
      await page.keyboard.press("Enter");
      await page.locator("[data-testid=v3-aia-draft-sent]").waitFor();
      await page.waitForTimeout(100);
      const landed = await page.evaluate(() => ({ testid: document.activeElement?.getAttribute("data-testid"), role: document.activeElement?.getAttribute("role"), text: document.activeElement?.textContent?.trim() }));
      report("d1440/chat: after «Одобрить и отправить» from the keyboard the focus is on the live «Отправлено» line, not on <body>", landed.testid === "v3-aia-draft-sent" && landed.role === "status" && landed.text === "Отправлено", landed);
      await context.close();
    }
  }

  // 10. «Чат» на любой ширине: панель и окно помещаются без прокрутки вбок для любого из семи агентов. Вкладки живут в шапке
  // остальных вкладок страницы агента: все шесть видны от 1280 px, и с трёхзначным числом на «На одобрение».
  {
    const { context, page } = await open("chat", "w1280");
    report("chat: the catalog still holds the seven agents this section walks through", JSON.stringify(await page.evaluate(() => window.__harness.agentKeys)) === JSON.stringify(AGENT_KEYS), null);
    await context.close();
  }
  for (const key of Object.keys(WIDE)) {
    const bad = [];
    const cut = [];
    for (const agent of AGENT_KEYS) {
      const { context, page } = await open("chat", key, { query: `agent=${agent}` });
      const fits = await page.evaluate((width) => document.documentElement.scrollWidth <= width + 1, WIDE[key].viewport.width);
      if (!fits) bad.push(agent);
      await context.close();
      if (WIDE[key].viewport.width >= 1280) {
        const overview = await open("overview", key, { query: `agent=${agent}` });
        const clip = await overview.page.evaluate(tabStripClip);
        if (clip.overflow > 1 || clip.hidden.length > 0) cut.push({ agent, ...clip });
        await overview.context.close();
      }
    }
    report(`${key}/chat: the full-screen chat fits the window for all seven agents`, bad.length === 0, bad);
    if (WIDE[key].viewport.width >= 1280) report(`${key}/overview: all six tabs fit their strip, none is cut off or scrolled`, cut.length === 0, cut);
  }
  // Число на «На одобрение» шире — трёхзначное: вкладкам по-прежнему хватает места.
  for (const key of ["w1668", "w1760", "w1900", "w1920"]) {
    const { context, page } = await open("overview", key, { query: "agent=director&drafts=140" });
    const clip = await page.evaluate(tabStripClip);
    report(`${key}/overview: six tabs with a three-digit count still fit their strip`, clip.overflow <= 1 && clip.hidden.length === 0, clip);
    await context.close();
  }
  for (const key of Object.keys(NARROW).concat("m390")) {
    const bad = [];
    for (const agent of ["director", "curator-my", "sales"]) {
      const { context, page } = await open("overview", key, { query: `agent=${agent}` });
      const header = await page.evaluate(() => {
        const box = document.querySelector("[data-slot=page-header]");
        const title = box.querySelector("h1");
        const help = box.querySelector("[aria-label^=Пояснение]");
        return { title: title.textContent, lines: Math.round(title.getBoundingClientRect().height / parseFloat(getComputedStyle(title).lineHeight)), helpBelow: help.getBoundingClientRect().top >= title.getBoundingClientRect().bottom - 2, height: Math.round(box.getBoundingClientRect().height) };
      });
      // 390 и 360: заголовок в одну строку и «?» рядом (шапка без маскота — те же 72 px, переключатели под заголовком); 320: заголовок может перенестись на вторую строку.
      if (header.helpBelow || header.height > (key === "m320" ? 112 : 80) || (key !== "m320" && header.lines !== 1)) bad.push(header);
      await context.close();
    }
    report(`${key}/overview: the page header with a mascot stays compact, the title is whole and «?» sits beside it`, bad.length === 0, bad);
  }
  for (const [name, key, query] of [["chat", "w1280", "agent=sales"], ["overview", "m390", "agent=curator-my"]]) {
    const { context, page } = await open(name, key, { query });
    const images = await page.evaluate(() => [...document.querySelectorAll("main img")].map((image) => ({ alt: image.getAttribute("alt"), hidden: image.getAttribute("aria-hidden") === "true" || Boolean(image.closest("[aria-hidden=true]")) })));
    // Чат — без маскотов (плитка агента со значком, холст «Чат C v2»); в шапке страницы агента маскот пока остаётся — декоративным.
    if (name === "chat") report(`${key}/chat: no mascots in the full-screen chat`, images.length === 0, images);
    else report(`${key}/${name}: mascots are decorative images (empty alt, hidden from the accessibility tree)`, images.length > 0 && images.every((image) => image.alt === "" && image.hidden), images);
    await context.close();
  }

  await browser.close();
  if (failed) process.exitCode = 1;
}

main().catch((error) => { console.error(error); process.exit(1); });
