"use strict";

/**
 * Браузерная точка входа стенда `tools-next-static-render.cjs`: настоящие компоненты «Нового вида» («Календарь», «Документы»,
 * «Шаблоны ответов», «База знаний» с «Фактами», «Командный чат») внутри настоящей оболочки на синтетике из `tools-next-fixtures.cjs`.
 * Адрес стенда — состояние: `router.push` меняет его с задержкой (так отвечает сервер), и страница пересчитывает свойства
 * так, как это делает `page.tsx` (вид и день календаря, открытая задача, раздел базы знаний). Серверные действия подменены
 * (`window.__harness.calls` пишет вызов и поля формы), `/api/v3/knowledge/*` отвечает заглушка `fetch`.
 */
const CLIENT_ENTRY = String.raw`
const React = require("react");
const { createRoot } = require("react-dom/client");
const { AppRouterContext } = require("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext, SearchParamsContext } = require("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { ImageConfigContext } = require("next/dist/shared/lib/image-config-context.shared-runtime");
const { imageConfigDefault } = require("next/dist/shared/lib/image-config");
const { AppShell } = require("@/components/staff/AppShell");
const { CalendarNextPage } = require("@/components/staff/calendar/next/CalendarNextPage");
const { gridDays, resolveDay, resolveView } = require("@/components/staff/calendar/types");
const { FilesNext } = require("@/components/staff/knowledge/next/FilesNext");
const { KnowledgeNextPage } = require("@/components/staff/knowledge/next/KnowledgeNextPage");
const { CompanyFactsNext } = require("@/components/staff/knowledge/facts/CompanyFactsNext");
const { TeamChatNextPage, TeamChatNextFailure } = require("@/components/staff/team-chat/next/TeamChatNextPage");
const h = React.createElement;
const fx = JSON.parse(document.getElementById("fixture").textContent);
window.__harness = { pushes: [], calls: [], history: [fx.search], requests: [], errors: [], actions: [], deleted: [], delay: 60, token: 0 };

/* ---- сервер календаря: те же вычисления, что у calendar/page.tsx ---- */
function serveCalendar(search) {
  const params = new URLSearchParams(search);
  const view = resolveView(params.get("view") ?? undefined);
  const target = params.get("task") ? fx.calendar.tasks.find((task) => task.id === params.get("task")) ?? null : null;
  const unavailable = params.get("task") && !target ? { key: (params.get("kind") ?? "case") + ":" + params.get("task"), returnHref: "/calendar?view=" + view + "&date=" + fx.today } : null;
  const day = params.get("date") ? resolveDay(params.get("date"), fx.today) : target?.day ?? fx.today;
  const requestIds = Object.fromEntries(fx.calendar.tasks.map((task, index) => [task.key, { change: "e0000000-1111-4111-8111-00000000" + String(index).padStart(4, "0"), complete: "e1000000-1111-4111-8111-00000000" + String(index).padStart(4, "0"), cancel: "e2000000-1111-4111-8111-00000000" + String(index).padStart(4, "0") }]));
  const tasks = fx.calendar.tasks;
  return {
    initialTaskKey: target?.key ?? null, unavailableTarget: unavailable,
    taskCapabilities: target?.kind === "case" ? { taskId: target.id, studentCaseId: target.studentCaseId, canAssign: true, canChangeVisibility: true, canReadCase: true } : null,
    view, day, today: fx.today, nowMinutes: 670, days: gridDays(view, day), tasks, readAccess: fx.calendar.readAccess,
    undatedContinuationPage: false, undatedNextHref: null, undatedCursor: null, cases: fx.calendar.cases, casesHaveMore: false,
    assignees: fx.participants.map((p) => ({ membershipId: p.membershipId, displayName: p.displayName })),
    actorMembershipId: fx.me, actor: fx.actor, taskRequestIds: requestIds, basePath: "/calendar",
  };
}

/* ---- заглушка /api/v3/knowledge ---- */
const K = fx.knowledge;
const byTitle = (a, b) => a.title.localeCompare(b.title, "ru") || a.id.localeCompare(b.id);
function kpage(list, params) {
  const limit = Number(params.get("limit") || 100);
  const afterId = params.get("afterId");
  const start = afterId ? list.findIndex((item) => item.id === afterId) + 1 : 0;
  const slice = list.slice(start, start + limit);
  const hasMore = start + limit < list.length;
  const last = slice[slice.length - 1];
  return { items: slice, hasMore, nextCursor: hasMore && last ? { title: last.title, id: last.id } : null };
}
function respond(path, params) {
  const [route, itemId, option] = path.split("/");
  const all = [...K.folders, ...K.items];
  if (route === "list") {
    const mode = params.get("mode");
    if (mode === "folders") return kpage([...K.folders].sort(byTitle), params);
    const area = params.get("area");
    if (mode === "search") {
      const search = (params.get("search") || "").toLowerCase();
      return kpage(all.filter((item) => item.area !== "secrets" && (!area || item.area === area) && item.title.toLowerCase().includes(search)).sort(byTitle), params);
    }
    if (mode === "inbox") return kpage(K.items.filter((item) => item.area === area && item.parent_id === null).sort(byTitle), params);
    if (mode === "review") return kpage(K.items.filter((item) => item.area === area && item.review_question).sort(byTitle), params);
    if (mode === "trash" || mode === "archive") return kpage([], params);
    const parent = params.get("parentId");
    return kpage(all.filter((item) => item.area === area && item.parent_id === (parent || null)).sort((a, b) => (a.kind === "folder" ? 0 : 1) - (b.kind === "folder" ? 0 : 1) || byTitle(a, b)), params);
  }
  if (route === "item" && !option) { const item = all.find((candidate) => candidate.id === itemId); return item ? { ...item, body: item.body ?? "" } : null; }
  if (route === "home") {
    const inside = (id) => all.filter((item) => item.parent_id === id).reduce((sum, item) => sum + (item.kind === "folder" ? inside(item.id) : 1), 0);
    const own = K.items.filter((item) => item.kind !== "folder");
    return {
      areas: Object.fromEntries(["internal", "clients", "raw", "secrets"].map((area) => {
        const here = own.filter((item) => item.area === area);
        return [area, { materials: here.length, inbox: here.filter((item) => !item.parent_id).length, review: here.filter((item) => item.review_question).length }];
      })),
      folders: Object.fromEntries(K.folders.map((folder) => [folder.id, inside(folder.id)]).filter(([, count]) => count)),
      recent: own.filter((item) => item.area !== "secrets").sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 6),
    };
  }
  if (route === "exports") return [];
  if (route === "clients" && !itemId) return { items: [], hasMore: false, nextCursor: null };
  if (route === "search-canonical") return { items: [], hasMore: false, nextCursor: null };
  return null;
}
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input.url, "http://kb.invalid");
  if (!url.pathname.startsWith("/api/v3/knowledge/")) return realFetch(input, init);
  const path = url.pathname.slice("/api/v3/knowledge/".length);
  window.__harness.requests.push(path + url.search);
  if (fx.hang && (path === "home" || (path.startsWith("list") && url.searchParams.get("mode") !== "folders"))) return new Promise(() => {});
  if (path === "command" && init && init.method === "POST") {
    const body = JSON.parse(init.body);
    window.__harness.calls.push(["knowledge-command", body.command]);
    const target = all0().find((item) => item.id === body.command.id);
    return new Response(JSON.stringify(target ? { ...target, version: target.version + 1, deleted_at: body.command.op === "trash" ? "2026-09-24T04:00:00.000Z" : null } : { ...body.command, id: "cccccccc-2222-4222-8222-000000009999", version: 1 }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  const body = respond(path, url.searchParams);
  return new Response(JSON.stringify(body ?? { error: "knowledge_not_found" }), { status: body ? 200 : 404, headers: { "Content-Type": "application/json" } });
};
function all0() { return [...K.folders, ...K.items]; }

/* ---- приложение ---- */
/* Страница после router.refresh(): сервер читает заново и присылает НОВЫЕ request_id создания (fx.refreshIds), как KnowledgeDocuments. */
const renewed = (value, epoch) => (epoch === 0 ? value : value + ":r" + epoch);
function body(search, epoch) {
  if (fx.screen === "calendar") return h(CalendarNextPage, serveCalendar(search));
  if (fx.screen === "chat") return fx.failure ? h(TeamChatNextFailure, fx.failure) : h(TeamChatNextPage, fx.chat);
  if (fx.screen === "documents") return h(KnowledgeNextPage, { commandScope: "x", section: "documents" }, h(FilesNext, { ...fx.files, createFolderRequestId: renewed(fx.files.createFolderRequestId, epoch), createFileRequestId: renewed(fx.files.createFileRequestId, epoch) }));
  if (fx.screen === "knowledge") return h(KnowledgeNextPage, { commandScope: fx.org + ":" + fx.me, section: null });
  if (fx.screen === "facts") return h(KnowledgeNextPage, { commandScope: "x", section: "facts" }, h(CompanyFactsNext, fx.facts));
  throw new Error("unknown screen " + fx.screen);
}

function App() {
  const [search, setSearch] = React.useState(fx.search);
  const [epoch, setEpoch] = React.useState(0);
  // Как Next 16: свой window.history.pushState меняет адрес и useSearchParams без запроса к серверу.
  React.useEffect(() => {
    const native = window.history.pushState;
    window.history.pushState = (data, unused, url) => {
      const next = new URL(String(url), "https://crm.invalid").search.slice(1); window.__harness.history.push(next); setSearch(next);
    };
    return () => { window.history.pushState = native; };
  }, []);
  const router = React.useMemo(() => ({
    // Как Next 16: новая навигация вытесняет ту, что ещё ждёт ответа сервера (она не применяется), поэтому доходит последняя.
    push(href) {
      window.__harness.pushes.push(href);
      const token = (window.__harness.token += 1);
      setTimeout(() => {
        if (token !== window.__harness.token) return;
        const next = new URL(href, "https://crm.invalid").search.slice(1); window.__harness.history.push(next); setSearch(next);
      }, window.__harness.delay);
    },
    replace(href) { window.__harness.pushes.push(href); },
    back() { const { history } = window.__harness; if (history.length > 1) { history.pop(); setSearch(history[history.length - 1]); } },
    refresh() { window.__harness.calls.push("refresh"); if (fx.refreshIds) setTimeout(() => setEpoch((value) => value + 1), 60); }, forward() {}, prefetch() {}, hmrRefresh() {},
  }), []);
  return h(AppRouterContext.Provider, { value: router },
    h(PathnameContext.Provider, { value: fx.pathname },
      h(SearchParamsContext.Provider, { value: new URLSearchParams(search) },
        h(ImageConfigContext.Provider, { value: { ...imageConfigDefault, unoptimized: true } },
          h("div", { className: "v3-world", "data-surface": "staff", "data-ui": "next" },
            h(AppShell, { actor: fx.actor, initialNotifications: null }, body(search, epoch)))))));
}
createRoot(document.getElementById("root")).render(h(App));
requestAnimationFrame(() => requestAnimationFrame(() => { document.documentElement.dataset.ready = "true"; }));
`;

module.exports = { CLIENT_ENTRY };
