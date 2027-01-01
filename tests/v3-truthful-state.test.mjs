import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

import { calendarUndatedOpenCount } from "../src/components/staff/calendar/types.ts";
import { caseMessageNotificationCopy } from "../src/components/staff/staff-notification-copy.ts";
import { isBoardRoute, isFillRoute } from "../src/lib/v3/board-layout.ts";
import {
  parsePipelineReturnTo,
  pipelineReturnFor,
  pipelineReturnHref,
  withPipelineReturn,
} from "../src/lib/v3/pipeline-return.ts";
import { databaseFact, formatSettingsCheck, settingsBlockingIntegrations, settingsIntegrations } from "../src/lib/v3/settings-health.ts";

/**
 * Трек A2 «честное состояние» (аудит production 26.09 только чтением): экран
 * считает то, что показывает, а «не проверялось», «не используется» и «не
 * подключён» — факты, а не тревога и не выдуманное число. Чистая логика
 * проверяется напрямую, компоненты — их деревом элементов без браузера и
 * без живого backend.
 */

const require = createRequire(import.meta.url);
const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

function compile(path, boundary) {
  const code = ts.transpileModule(source(path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const compiled = { exports: {} };
  new Function("require", "module", "exports", code)((id) => boundary(id) ?? require(id), compiled, compiled.exports);
  return compiled.exports;
}

function findElements(node, predicate, found = []) {
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, found);
    return found;
  }
  if (!node || typeof node !== "object" || !("props" in node)) return found;
  if (predicate(node)) found.push(node);
  findElements(node.props.children, predicate, found);
  return found;
}

function textOf(node) {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return textOf(node.props?.children);
}

/* ------------------------------------------------------------ Настройки */

const OBSERVED = "Данные на 26.09.2026, 12:00 (Бишкек).";
const NOW = new Date("2026-09-27T04:00:00.000Z");
// Production 26–27.09: вебхук WAHA снят, Gemini и amoCRM не настраивали.
const PRODUCTION_26_09 = Object.freeze({
  waha: { display: "not_configured", sessionStatus: undefined, observedAt: null },
  gemini: "not_configured",
  amo: { status: "blocked", reason: "configuration_missing" },
});
const byKey = (rows) => Object.fromEntries(rows.map((row) => [row.key, row]));

// Э6 (27.09.2026): one «Интеграции» table instead of the «Состояние» cards,
// the «Требует внимания» list and the «Интеграции» cards; one warning on top —
// only when a configured provider is broken and work stops.
test("settings: unconfigured providers, an unchecked check and a deliberately unconnected WhatsApp are facts, not a warning", () => {
  const rows = byKey(settingsIntegrations(PRODUCTION_26_09, NOW));
  assert.deepEqual(Object.keys(rows), ["whatsapp", "amocrm", "gemini"], "one row per provider, WhatsApp first");
  assert.equal(rows.whatsapp.state, "не подключён");
  assert.equal(rows.whatsapp.tone, "off");
  assert.equal(rows.whatsapp.checkedText, null, "no session read: no check time is claimed");
  assert.equal(rows.whatsapp.checkable, true, "WhatsApp has a check — «нет данных», not «—»");
  assert.match(rows.whatsapp.without, /не приходят в CRM/u);
  // 20.10.2026: the Admin connects it himself — QR or a code by phone number, in the block under the table.
  assert.deepEqual(rows.whatsapp.action, {
    handoff: null,
    link: { label: "Подключить WhatsApp", href: "/settings?section=integrations#whatsapp-connect" },
  });
  for (const key of ["gemini", "amocrm"]) {
    assert.equal(rows[key].state, "не используется", key);
    assert.equal(rows[key].tone, "off", key);
    assert.equal(rows[key].checkable, false, key);
    assert.equal(rows[key].action, null, key);
  }
  // Production 26.09 showed «Требует внимания 4»; nothing here stops work.
  assert.deepEqual(settingsBlockingIntegrations(settingsIntegrations(PRODUCTION_26_09, NOW)), []);
  assert.equal(databaseFact({ checked: false, status: "unavailable", observed: OBSERVED }), "не проверялось");
  assert.equal(databaseFact({ checked: true, status: "ready", observed: OBSERVED }), `доступна · ${OBSERVED}`);
  // A disabled feature is «не используется» too.
  assert.equal(byKey(settingsIntegrations({ ...PRODUCTION_26_09, amo: { status: "blocked", reason: "feature_disabled" } }, NOW)).amocrm.blocksWork, false);
});

test("settings: a configured but broken provider is the one warning, with its reason; unverified is not", () => {
  const rows = byKey(settingsIntegrations({
    waha: { display: "blocked", sessionStatus: "SCAN_QR_CODE", observedAt: "2026-09-26T08:15:00.000Z" },
    gemini: "blocked",
    amo: { status: "blocked", reason: "token_unavailable" },
  }, NOW));
  assert.equal(rows.whatsapp.state, "заблокирован");
  assert.equal(rows.whatsapp.detail, "Требуется подключение WhatsApp по QR-коду.");
  assert.equal(rows.whatsapp.checkedText, "26.09 14:15", "Bishkek time, no year in the current year");
  assert.equal(rows.gemini.state, "заблокирован");
  assert.equal(rows.gemini.detail, "Параметры подключения некорректны.");
  assert.equal(rows.amocrm.state, "заблокирована");
  assert.equal(rows.amocrm.detail, "Доступ к аккаунту amoCRM не подтверждён.");
  assert.deepEqual(settingsBlockingIntegrations(Object.values(rows)).map((row) => row.key), ["whatsapp", "amocrm", "gemini"]);
  // A session that waits for a scan is linked by the Admin himself (20.10.2026); the other server-side steps name who does them.
  assert.deepEqual(rows.whatsapp.action, {
    handoff: null,
    link: { label: "Подключить WhatsApp", href: "/settings?section=integrations#whatsapp-connect" },
  });
  for (const key of ["amocrm", "gemini"]) {
    assert.deepEqual(rows[key].action, { handoff: "Передать техническому специалисту: исправить параметры на сервере", link: null }, key);
  }

  const unverified = byKey(settingsIntegrations({
    waha: { display: "ready", sessionStatus: "WORKING", observedAt: "2026-09-27T03:59:00.000Z" },
    gemini: "configured_not_verified",
    amo: { status: "ready" },
  }, NOW));
  assert.equal(unverified.whatsapp.state, "подключён");
  assert.deepEqual(unverified.whatsapp.action, { handoff: null, link: { label: "Открыть Inbox", href: "/inbox" } });
  assert.equal(unverified.gemini.action.handoff, "Передать техническому специалисту: проверить работу сервиса на сервере");
  assert.equal(unverified.amocrm.action.handoff, "Передать техническому специалисту: проверить синхронизацию на сервере");
  for (const row of [...Object.values(rows), ...Object.values(unverified)]) {
    if (row.action) assert.ok(row.action.link || /технический специалист|техническому специалисту/u.test(row.action.handoff), `${row.key}: a path or an owner`);
  }
  assert.equal(unverified.whatsapp.without, null);
  assert.equal(unverified.gemini.state, "настроен, не проверен");
  assert.equal(unverified.amocrm.state, "настроена, не проверена");
  assert.deepEqual(settingsBlockingIntegrations(Object.values(unverified)), [], "unverified is not blocked");
  assert.equal(formatSettingsCheck("2025-12-31T10:00:00.000Z", NOW), "31.12.25 16:00", "another year is named");
  assert.equal(formatSettingsCheck("not a date", NOW), null);
});

test("settings: the warning above the sections exists only when work stops, and it has no side stripes", () => {
  const { BlockingNotice } = compile("src/components/staff/settings-next/BlockingNotice.tsx", (id) => {
    if (id === "next/link") return { default: function Link() { return null; } };
    if (id === "@/components/ui/button") return { Button: function Button() { return null; } };
    if (id === "lucide-react") return { AlertTriangleIcon: function AlertTriangleIcon() { return null; } };
    return undefined;
  });
  assert.equal(BlockingNotice({ rows: settingsIntegrations(PRODUCTION_26_09, NOW), href: "/settings?section=integrations" }), null);
  const blocked = settingsIntegrations({ ...PRODUCTION_26_09, amo: { status: "blocked", reason: "configuration_invalid" } }, NOW);
  const banner = BlockingNotice({ rows: blocked, href: "/settings?section=integrations" });
  assert.match(textOf(banner), /Не работает: amoCRM — параметры подключения некорректны\./u);
  assert.equal(findElements(banner, (node) => node.type?.name === "Link")[0].props.href, "/settings?section=integrations");
  // На самих «Интеграциях» то же предупреждение стоит в таблице: баннера над ней нет, на остальных разделах он есть.
  assert.match(source("src/components/staff/settings-next/SettingsNextPage.tsx"), /props\.section === "integrations" \? null : <BlockingNotice rows=\{props\.integrations\} href=\{props\.integrationsHref\} \/>/u);
  assert.doesNotMatch(source("src/components/staff/settings-next/BlockingNotice.tsx"), /v3-edge-|border-s-2|Требует внимания/u, "no side-stripe cards, no second attention list");
  assert.doesNotMatch(source("src/components/staff/settings-next/SettingsNextPage.tsx"), /виден только администратору|>\s*админ\s*</u);
});

test("settings journal: the type filter is hidden only when there is nothing to filter and nothing active — an active type keeps «Все»", () => {
  const { journalNextProps } = compile("src/lib/v3/settings-next-journal.ts", (id) => {
    if (id === "@/lib/v3/wording") return { journalActor: String, journalEvent: () => null, journalEventText: String, journalObject: (key) => key };
    if (id === "@/lib/v3/settings-journal-contract") return { journalNotice: () => null };
    return undefined;
  });
  const types = (facets, filters) => journalNextProps({
    entries: [], status: "ready", exportEnabled: false, exportRequestId: "r", now: NOW, facets: { objectTypes: facets }, filters,
    hrefFor: (next) => (next.objectType ? `/journal?type=${next.objectType}` : "/journal"),
  }).types;
  assert.equal(types([], {}), null, "no types and no filter: a lone «Все» chip is noise");
  assert.equal(types([{ key: "lead", count: 3 }], {}).length, 2, "«Все» and the type to filter by");
  const kept = types([], { objectType: "lead" });
  assert.equal(kept.length, 1, "a filter from the address needs a visible way back");
  assert.equal(kept[0].href, "/journal", "«Все» clears the filter");
  assert.equal(kept[0].active, false);
});

test("settings: a working WhatsApp session with intake switched off says so plainly instead of «подключён»", () => {
  const working = { display: "ready", sessionStatus: "WORKING", observedAt: "2026-09-27T03:59:00.000Z" };
  const off = byKey(settingsIntegrations({ ...PRODUCTION_26_09, waha: { ...working, ingressEnabled: false } }, NOW)).whatsapp;
  assert.equal(off.state, "приём выключен");
  assert.equal(off.tone, "warn");
  assert.match(off.detail, /Приём сообщений выключен на сервере\./u);
  assert.match(off.detail, /Входящие не попадают в CRM/u);
  assert.equal(off.blocksWork, false, "a staged setup is not an alarm");
  assert.deepEqual(off.action, {
    handoff: "Передать техническому специалисту: включить приём сообщений на сервере",
    link: { label: "Открыть Inbox", href: "/inbox" },
  });
  // Switched on, or the fact not passed at all: «подключён» as before.
  for (const ingressEnabled of [true, undefined]) {
    const on = byKey(settingsIntegrations({ ...PRODUCTION_26_09, waha: { ...working, ingressEnabled } }, NOW)).whatsapp;
    assert.equal(on.state, "подключён");
    assert.equal(on.detail, null);
  }
  // A broken or missing session keeps its own state and adds the intake fact.
  const blocked = byKey(settingsIntegrations({
    ...PRODUCTION_26_09,
    waha: { display: "blocked", sessionStatus: "SCAN_QR_CODE", observedAt: working.observedAt, ingressEnabled: false },
  }, NOW)).whatsapp;
  assert.equal(blocked.state, "заблокирован");
  assert.equal(blocked.detail, "Требуется подключение WhatsApp по QR-коду. Приём сообщений выключен на сервере.");
  const missing = byKey(settingsIntegrations({
    ...PRODUCTION_26_09,
    waha: { display: "not_configured", sessionStatus: undefined, observedAt: null, ingressEnabled: false },
  }, NOW)).whatsapp;
  assert.equal(missing.state, "не подключён");
  assert.equal(missing.detail, "Приём сообщений выключен на сервере.");
});

test("WhatsApp page: the banner says intake is off when the session works but the server does not receive", () => {
  const { Inbox } = inboxModule();
  const view = { ...EMPTY_VIEW, channelState: "intake_off" };
  const page = Inbox({ view, profileHref: null, settingsHref: null });
  assert.equal(page.props["data-testid"], "v3-inbox", "not the «не подключён» page: the session is connected");
  const banner = findElements(page, (node) => node.props?.["data-testid"] === "v3-inbox-channel-status");
  assert.equal(banner.length, 1);
  assert.match(textOf(banner[0]), /Приём сообщений выключен на сервере/u);
  assert.doesNotMatch(textOf(banner[0]), /WhatsApp подключён/u);
  const adapter = source("src/lib/v3/inbox-source.ts");
  assert.match(adapter, /channelState === "ready" && !isPlatformWahaIngressEnabled\(\)\s*\? "intake_off"/u);
  assert.match(source("src/lib/v3/settings-source.ts"), /ingressEnabled: isPlatformWahaIngressEnabled\(\),/u);
  assert.match(source("src/lib/server/platform-waha-ingress-config.ts"), /EVO_PLATFORM_WAHA_INGRESS_ENABLED === "1"/u);
});

test("settings source reads the integrations once and tells an unchecked database from a failed check by the switch", () => {
  const settings = source("src/lib/v3/settings-source.ts");
  assert.match(settings, /checked: isPlatformP7BObservabilityEnabled\(\),/u);
  assert.match(settings, /return settingsIntegrations\(\{/u);
  assert.doesNotMatch(settings, /readHealth|settingsHealth/u);
  const page = source("src/app/(staff)/settings/page.tsx");
  assert.match(page, /if \(params\.section === "state"\) redirect\("\/settings\?section=integrations"\);/u);
  assert.match(page, /const section = isSectionKey\(params\.section\) \? params\.section : "staff";/u, "settings open on «Сотрудники»");
});

/* ------------------------------------------------------------ WhatsApp */

function inboxModule() {
  return compile("src/components/staff/Inbox.tsx", (id) => {
    if (id === "next/link") return { default: function Link() { return null; } };
    if (id === "@/components/icons") return { Icon: () => null };
    if (id === "@/components/ui") return { btnGhostCls: "" };
    if (id === "@/components/staff/inbox/InboxMessageMedia") return { InboxMessageMedia: () => null };
    if (id === "@/components/staff/Pill") return { Pill: () => null };
    if (id === "@/components/staff/blocks/StatusChip") return { StageChip: () => null };
    if (id === "@/components/staff/inbox/InboxChat") return { InboxChat: () => null };
    if (id === "@/components/staff/inbox/InboxListPulse") return { InboxListPulse: () => null };
    if (id === "@/components/staff/queue/FilterMenu") return { FilterMenu: function FilterMenu() { return null; } };
    if (id === "@/components/staff/queue/queue-buttons") return { QUEUE_SECONDARY: "" };
    if (id === "@/components/staff/telephony/DialButton") return { DialButton: () => null };
    return undefined;
  });
}

const EMPTY_VIEW = Object.freeze({
  conversations: [], selected: null, queueCurrentHref: "/inbox", queueNewestHref: null, queueOlderHref: null,
  searchQuery: null, sort: "newest", sortHrefs: { newest: "/inbox", unanswered: "/inbox?sort=unanswered" },
  channelState: "not_connected", listPulse: null,
});

test("WhatsApp page (07.10.2026): a working channel says nothing; two chats ending in the same four digits read differently", () => {
  const { Inbox } = inboxModule();
  const row = (id, person, phone) => ({ id, person, phone, queue: "sales", status: "open", updatedAt: "07.10 12:40",
    waitingSince: null, awaitingReplyFor: null, href: `/inbox?conversation=${id}` });
  const rows = [row("a", "Айгуль", "+996 ••• 12 46 64"), row("b", "WhatsApp", "+996 ••• 90 46 64"), row("c", "Аружан Примерова", null)];
  const list = Inbox({ view: { ...EMPTY_VIEW, channelState: "ready", conversations: rows }, profileHref: null, settingsHref: null });
  assert.equal(findElements(list, (node) => node.props?.["data-testid"] === "v3-inbox-channel-status").length, 0,
    "no «WhatsApp подключён», no check time");
  assert.doesNotMatch(textOf(list), /подключён|[Пп]роверено/u);
  const isPhone = (node) => node.type?.name === "ContactPhone";
  const rowsShown = findElements(list, (node) => node.props?.["data-testid"] === "v3-inbox-row");
  assert.deepEqual(rowsShown.map((node) => [textOf(node).replace(/07\.10 12:40/u, ""), findElements(node, isPhone)[0]?.props.phone ?? null]),
    [["Айгуль", "+996 ••• 12 46 64"], ["WhatsApp", "+996 ••• 90 46 64"], ["Аружан Примерова", null]],
    "name (or «WhatsApp») with its number; a chat without one keeps its subject");
  const phone = findElements(list, isPhone)[0];
  const rendered = phone.type(phone.props);
  assert.equal(rendered.props["data-testid"], "v3-inbox-contact-phone");
  assert.equal(rendered.props.children[0].props["aria-hidden"], "true");
  assert.equal(textOf(rendered.props.children[0]), "+996 ••• 12 46 64");
  assert.equal(textOf(rendered.props.children[1]), "+996, скрыто, 12 46 64", "the screen reader hears the number, not three bullets");

  const selected = (channelState) => ({ ...rows[0], channelState, canonicalContext: { leadId: null, clientId: null, studentCaseId: null },
    chat: { messages: [], hasOlder: false, attempts: [], latestInboundMessageId: null, replyAccess: "allowed", stage: null, readAt: "", pulse: "" } });
  const open = Inbox({ view: { ...EMPTY_VIEW, channelState: "ready", conversations: rows, selected: selected("ready") },
    profileHref: null, settingsHref: null, storageScope: "o:m" });
  const [thread] = findElements(open, (node) => node.props?.["data-testid"] === "v3-inbox-thread");
  assert.equal(thread.props["aria-label"], "Переписка: Айгуль, +996, скрыто, 12 46 64");
  assert.deepEqual(findElements(thread, (node) => node.type?.name === "InboxChat").map((node) => node.props.person),
    ["Айгуль, +996, скрыто, 12 46 64"], "the message log is labelled with the spoken number too (two «WhatsApp» chats differ)");
  assert.equal(findElements(thread, (node) => node.props?.["data-testid"] === "v3-inbox-thread-channel").length, 0);
  assert.deepEqual(findElements(thread, (node) => node.type?.name === "ContactPhone").map((node) => node.props.phone), ["+996 ••• 12 46 64"],
    "the number under the name");

  for (const [state, warning] of [["attention", "WhatsApp требует проверки"], ["intake_off", "Приём сообщений выключен на сервере"],
    ["unavailable", "Не удалось получить состояние WhatsApp"], ["unknown", "Состояние WhatsApp не подтверждено"]]) {
    const page = Inbox({ view: { ...EMPTY_VIEW, channelState: state, conversations: rows, selected: selected(state) },
      profileHref: null, settingsHref: null, storageScope: "o:m" });
    const [line] = findElements(page, (node) => node.props?.["data-testid"] === "v3-inbox-thread-channel");
    assert.equal(textOf(line), warning, state);
    assert.match(line.props.className, /text-warn/u, `${state}: a problem stays visible`);
  }
});

test("WhatsApp empty pane: «Все ответы даны» only for a healthy channel and a fully read list; a warned channel never claims a clean state", () => {
  const { Inbox } = inboxModule();
  const answered = { id: "a", person: "Айгуль", phone: null, queue: "sales", status: "open", updatedAt: "07.10 12:40",
    waitingSince: null, awaitingReplyFor: null, href: "/inbox?conversation=a" };
  const pane = (view) => textOf(findElements(Inbox({ view, profileHref: null, settingsHref: null }),
    (node) => node.props?.["data-testid"] === "v3-inbox-next")[0]);
  assert.equal(pane({ ...EMPTY_VIEW, channelState: "ready", conversations: [answered] }), "Все ответы даны");
  for (const state of ["attention", "intake_off", "unavailable", "unknown"]) {
    assert.equal(pane({ ...EMPTY_VIEW, channelState: state, conversations: [answered] }), "Выберите диалог слева",
      `${state}: the pane does not reassure next to the channel warning`);
  }
  assert.equal(pane({ ...EMPTY_VIEW, channelState: "ready", conversations: [answered], queueOlderHref: "/inbox?before=x" }),
    "Выберите диалог слева", "another page may still hold waiting chats");
});

test("WhatsApp not connected: one honest state instead of «не подтверждено» and an empty list", () => {
  const { Inbox, inboxNotConnected } = inboxModule();
  const admin = Inbox({ view: EMPTY_VIEW, profileHref: null, settingsHref: "/settings?section=integrations" });
  assert.equal(admin.props["data-testid"], "v3-inbox-not-connected");
  // Тому, кто подключает, — к нему, а не о нём в третьем лице (чек-лист 23.11).
  assert.match(textOf(admin), /^WhatsApp не подключён — подключите в настройках/u);
  assert.doesNotMatch(textOf(admin), /не подтверждено|Пока нет доступных диалогов|Найти/u);
  const [settings] = findElements(admin, (node) => node.type?.name === "Link");
  assert.equal(settings.props.href, "/settings?section=integrations");
  assert.equal(textOf(settings), "Открыть настройки");
  assert.doesNotMatch(settings.props.className, /bg-accent/u, "a quiet link, not a second red action");

  // Everyone else gets the same fact without a link they cannot use.
  const staff = Inbox({ view: EMPTY_VIEW, profileHref: null, settingsHref: null });
  assert.equal(findElements(staff, (node) => node.type?.name === "Link").length, 0);

  // Filters, older pages, existing conversations or another state keep the list.
  assert.equal(inboxNotConnected(EMPTY_VIEW), true);
  // «Сортировка» orders chats, it does not hide them: no chat in either order.
  assert.equal(inboxNotConnected({ ...EMPTY_VIEW, sort: "unanswered" }), true);
  for (const view of [
    { ...EMPTY_VIEW, searchQuery: "Имя" },
    { ...EMPTY_VIEW, queueNewestHref: "/inbox" },
    { ...EMPTY_VIEW, channelState: "unknown" },
    { ...EMPTY_VIEW, channelState: "unavailable" },
    { ...EMPTY_VIEW, conversations: [{ id: "c", person: "Абитуриент", href: "/inbox?conversation=c" }] },
  ]) {
    assert.equal(inboxNotConnected(view), false, JSON.stringify(view));
    assert.equal(Inbox({ view, profileHref: null, settingsHref: null }).props["data-testid"], "v3-inbox");
  }
});

// Кому на странице «не подключён» видна ссылка на настройки, проверяет поведением ui-next-chats.
test("«Inbox»: нет строки сессии — «не подключён», сбой чтения остаётся «недоступен»", () => {
  const adapter = source("src/lib/v3/inbox-source.ts");
  // No session row is «not connected»; a failed read stays «unavailable».
  assert.match(adapter, /health === null\s*\? "not_connected"/u);
  assert.match(adapter, /return Object\.freeze\(\{ channelState: "unavailable" \}\);/u);
});

test("WhatsApp fills the window from the shell column instead of its own 100dvh", () => {
  assert.equal(isFillRoute("/inbox"), true);
  assert.equal(isBoardRoute("/inbox"), false, "no icon rail on WhatsApp");
  for (const board of ["/pipeline", "/admissions-pipeline"]) assert.equal(isFillRoute(board), true);
  for (const other of ["/profile", "/inbox/x", null]) assert.equal(isFillRoute(other), false);
  // «Чат» ИИ-агента — чат во всю высоту окна, но только его вкладка, а не обзор и не хаб. С #1306 вкладка по умолчанию —
  // «Чат» (`command`), поэтому и адрес без `?tab=` — это чат.
  assert.equal(isFillRoute("/ai-agents/director", "command"), true);
  assert.equal(isFillRoute("/ai-agents/curator-cn", "command"), true);
  assert.equal(isFillRoute("/ai-agents/director", null), true, "без ?tab= страница агента открывается на «Чате»");
  for (const [path, tab] of [["/ai-agents/director", "runs"], ["/ai-agents", "command"], ["/ai-agents/director/x", "command"], ["/profile", "command"]]) {
    assert.equal(isFillRoute(path, tab), false, `${path}?tab=${tab}`);
  }
  const shell = source("src/components/staff/PartShell.tsx");
  assert.doesNotMatch(shell, /h-dvh/u);
  assert.match(shell, /fill \? "flex flex-col py-6 md:min-h-0 md:flex-1"/u);
  const app = source("src/components/staff/AppShell.tsx");
  assert.match(app, /fill && "md:flex md:h-dvh md:flex-col"/u);
  assert.match(app, /fill && "md:flex md:min-h-0 md:flex-1 md:flex-col md:overflow-y-auto"/u);
  // Рейка 64 px — только выбор сотрудника (cookie), а не адрес и не ширина окна: меню одно на всех страницах (06.11.2026).
  assert.match(app, /const rail = collapsed;/u);
  assert.doesNotMatch(app, /max-2xl|const rail = board/u);
});

/* ----------------------------------------------------------- Календарь */

test("calendar «Без срока»: only open tasks, a lower bound with more pages, no number on a continuation", () => {
  const tasks = [
    { day: null, state: "open" }, { day: null, state: "in_progress" }, { day: null, state: "blocked" },
    { day: null, state: "done" }, { day: null, state: "cancelled" }, { day: "2026-09-26", state: "open" },
  ];
  assert.equal(calendarUndatedOpenCount(tasks, false, false), "3");
  // Audit 26.09: one undated task marked «выполнена» read «Без срока — 1».
  assert.equal(calendarUndatedOpenCount([{ day: null, state: "done" }], false, false), "0");
  assert.equal(calendarUndatedOpenCount(tasks, false, true), "3+");
  assert.equal(calendarUndatedOpenCount([{ day: null, state: "done" }], false, true), null);
  assert.equal(calendarUndatedOpenCount(tasks, true, false), null);
  const calendar = source("src/components/staff/calendar/Calendar.tsx");
  assert.match(calendar, /calendarUndatedOpenCount\(unscheduled, undatedContinuationPage, undatedNextHref !== null\)/u);
  assert.match(calendar, /undatedOpen === null \? "Без срока" : `Без срока — \$\{undatedOpen\}`/u);
  assert.doesNotMatch(calendar, /undatedCount/u, "the read's total counts closed tasks too");
});

/* ------------------------------------------------------------ Lead 360 */

const LEAD = "aaaaaaaa-1111-4111-8111-000000000005";
const OWNER = "bbbbbbbb-2222-4222-8222-000000000002";

test("lead card from the board panel returns to the same board state", () => {
  const board = pipelineReturnHref(new URLSearchParams(`q=Тимур&due=unscheduled&owner=${OWNER}&handed=all&lead=${LEAD}&evil=1&due=today`));
  assert.equal(board, `/pipeline?q=${encodeURIComponent("Тимур").replace(/%20/gu, "+")}&due=unscheduled&owner=${OWNER}&handed=all&lead=${LEAD}`);
  assert.equal(pipelineReturnHref(null), "/pipeline");
  assert.equal(parsePipelineReturnTo(board), board);
  assert.equal(parsePipelineReturnTo("/pipeline"), "/pipeline");
  assert.equal(parsePipelineReturnTo("/pipeline?stage=handed_off"), "/pipeline?stage=handed_off");
  assert.equal(parsePipelineReturnTo(`/pipeline?partner=${OWNER}`), `/pipeline?partner=${OWNER}`, "back from «Партнёры»");
  for (const bad of [
    "/pipeline?evil=1", "/pipeline?due=later", "/pipeline?stage=nope", "/pipeline?lead=x", "/pipeline?partner=x",
    "/pipeline?due=today&due=overdue", "/pipeline?owner=", "/pipeline#x", "/v3/pipelines",
    "/profile?id=1", "https://evil.example/pipeline", "//evil.example/v3/pipeline", `/pipeline?q=${"я".repeat(201)}`, 42, null,
  ]) {
    assert.equal(parsePipelineReturnTo(bad), null, String(bad));
  }
  assert.equal(withPipelineReturn(`/profile?id=${LEAD}`, board), `/profile?id=${LEAD}&returnTo=${encodeURIComponent(board)}`);

  const pipeline = source("src/components/staff/Pipeline.tsx");
  // Э7: «Открыть карточку лида» — ссылка шапки общей боковой панели (`SidePanel`).
  assert.match(pipeline, /open=\{\{ href: withPipelineReturn\(lead\.href, returnTo\), label: "Открыть карточку лида", prefetch: false \}\}/u);
  assert.match(pipeline, /returnTo=\{pipelineReturnHref\(search\)\}/u);
  const profile = source("src/app/(staff)/profile/page.tsx");
  // Воронка открыта тем, кто ведёт продажи: куратору с правом на лида своего студента прежний адрес не предлагается (28.12.2026).
  const reader = (...permissionKeys) => ({ systemRole: "staff", presentationRole: null, assignments: [], permissionKeys: ["lead.read", ...permissionKeys] });
  assert.equal(pipelineReturnFor(reader("lead.sales.workflow.manage"), board), board);
  assert.equal(pipelineReturnFor(reader("lead.sales.workflow.manage"), "/pipeline?evil=1"), null);
  assert.equal(pipelineReturnFor(reader("case.read.full"), board), null);
  // Дело с «Воронки поступления» (06.11.2026, #1377): строгий адрес доски стоит последним в цепочке и берётся, только когда ни один из трёх других не принят.
  assert.match(profile, /const boardReturnTo = requestsReturnTo \|\| studentsReturnTo \|\| pipelineReturnTo \? null : parseAdmissionsBoardReturnTo\(singleSearchParam\(params\.returnTo\)\);/u);
  assert.match(profile, /const listReturnTo = requestsReturnTo \?\? studentsReturnTo \?\? pipelineReturnTo \?\? boardReturnTo;/u);
  assert.match(profile, /<Link href=\{requestsReturnTo \?\? boardReturnTo \?\? directoryHref\}/u);
  // A lead opened without a return address goes back to the board it lives on.
  assert.match(profile, /listReturnTo === null && leadParam && !hasCaseParam && staffCanAccessRoute\(actor, PIPELINE_PATH\)/u);
  assert.match(profile, /\{requestsReturnTo \? "К списку заявок" : pipelineBackHref \? "К воронке продаж" : "К списку студентов"\}/u);
  assert.match(profile, /href=\{requestsReturnTo \?\? pipelineBackHref \?\? directoryHref\}/u);
  // The English «Sales» card title is gone.
  const tabs = source("src/components/staff/profile/tabs.tsx");
  assert.doesNotMatch(tabs, /title="Sales"/u);
  assert.match(tabs, /title="Продажи"/u);
});

/* ------------------------------------------------ Уведомления и подписи */

test("a case message notification does not repeat the author as the case", () => {
  assert.equal(caseMessageNotificationCopy("Абитуриент Тестов", "Абитуриент Тестов"), "Абитуриент Тестов: новое сообщение в переписке");
  assert.equal(caseMessageNotificationCopy("Абитуриент Тестов ", "абитуриент тестов"), "Абитуриент Тестов: новое сообщение в переписке");
  assert.equal(caseMessageNotificationCopy("  ", "Абитуриент Тестов"), "Новое сообщение в переписке по делу");
  assert.equal(caseMessageNotificationCopy("Куратор Первый", "Абитуриент Тестов"), "Куратор Первый: новое сообщение в переписке · Абитуриент Тестов");
  assert.equal(caseMessageNotificationCopy(null, "Абитуриент Тестов"), "Новое сообщение в переписке по делу");
  assert.equal(caseMessageNotificationCopy("Куратор Первый", null), "Новое сообщение в переписке по делу");
  assert.match(source("src/components/staff/StaffNotifications.tsx"), /return caseMessageNotificationCopy\(item\.actorDisplayName, item\.studentDisplayName\);/u);
});

test("placeholders say what is missing: an unknown country", () => {
  // Одна склейка строки студента: «Страна не указана» только для пустой страны, а записанная страна — словом.
  const rowMeta = source("src/components/staff/students/StudentsQueueTable.tsx");
  assert.match(rowMeta, /row\.targetCountry\?\.trim\(\) \? caseCountry\(row\.targetCountry\) : "Страна не указана"/u);
  assert.match(source("src/components/staff/students/StudentsDirectoryFallback.tsx"), /const meta = studentsRowMeta\(row\);/u);
  for (const file of ["src/components/staff/students/StudentsQueueTable.tsx", "src/components/staff/students/StudentsDirectoryFallback.tsx"]) {
    assert.doesNotMatch(source(file), /"не указано"/u, file);
  }
});
