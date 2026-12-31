// Экран «Партнёры» на выдуманных данных: что доступно в каком состоянии. Рендер настоящих компонентов без браузера.
// node --experimental-strip-types --test tests/b2b-partners-screen.test.mjs
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const cache = new Map();
const overrides = {
  "server-only": {},
  "next/link": { __esModule: true, default: (props) => createElement("a", props) },
  "next/navigation": { useRouter: () => ({ push() {}, refresh() {} }) },
  "@/lib/b2b-actions": { runB2bCommandAction: async () => ({}), sendB2bChatMessageAction: async () => ({}) },
  "@/lib/platform-ai-agents-actions": { startAiAgentRunAction: async () => ({}) },
};
function load(path) {
  if (cache.has(path)) return cache.get(path).exports;
  const code = ts.transpileModule(read(path), { fileName: path, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText;
  const compiled = { exports: {} };
  cache.set(path, compiled);
  const file = (base) => [`${base}.ts`, `${base}.tsx`, base, `${base}/index.ts`, `${base}/index.tsx`]
    .find((candidate) => existsSync(new URL(`../${candidate}`, import.meta.url)) && /\.tsx?$/.test(candidate));
  new Function("require", "module", "exports", code)((id) => {
    if (id in overrides) return overrides[id];
    if (id.endsWith(".json") && /^(@\/|\.)/u.test(id)) return JSON.parse(read(id.startsWith("@/") ? join("src", id.slice(2)) : join(dirname(path), id)));
    if (id.startsWith("@/")) return load(file(join("src", id.slice(2))) ?? assert.fail(id));
    if (id.startsWith(".")) return load(file(join(dirname(path), id)) ?? assert.fail(`${path}: ${id}`));
    return require(id);
  }, compiled, compiled.exports);
  return compiled.exports;
}

const { PartnersScreen } = load("src/components/staff/partners-next/PartnersScreen.tsx");
const { PartnerDetailsBody } = load("src/components/staff/partners-next/PartnerDetails.tsx");
const { b2bFirstPartnerId, b2bGroups, b2bNextMessageKind, b2bTodo } = load("src/lib/v3/b2b.ts");
const id = (n) => `${n}0000000-0000-4000-8000-000000000001`;
const NOW = "2026-12-31T06:00:00.000Z";

const row = (n, over = {}) => ({
  id: id(n), name: `Организация ${n}`, kind: "school", city: "Бишкек", stage: "found", priority: "normal", doNotContact: false,
  pending: null, awaitingUs: false, reminderDue: false, lastAt: null, lastFromUs: false, lastText: null, ...over,
});
const board = { status: "ready", value: { newToday: 1, newLimit: 10, partners: [
  row(2, { stage: "replied", awaitingUs: true }), row(3), row(4, { doNotContact: true, stage: "declined" }),
] } };

const card = (over = {}, partner = {}) => ({ status: "ready", value: {
  partner: {
    id: id(2), name: "Организация 2", kind: "school", city: "Бишкек", website: "https://example.com", summary: null, source: "manual",
    sourceUrl: "javascript:alert(1)", stage: "qualified", priority: "normal", doNotContact: false, doNotContactReason: null,
    nextReminderOn: null, ownerName: null, ...partner,
  },
  contacts: [{ id: id(5), channel: "email", value: "info@example.com", personName: null, roleTitle: null, sourceUrl: null }],
  feed: [], pending: null, chats: [], log: [], ...over,
} });

const render = (props) => renderToStaticMarkup(createElement(PartnersScreen, {
  board, card: card(), selectedId: id(2), readOnly: false, nowIso: NOW, ...props,
}));
// Карточка партнёра живёт в выезжающей панели: до открытия её на экране нет, поэтому рисуем содержимое отдельно.
const details = (value, readOnly = false) => renderToStaticMarkup(createElement(PartnerDetailsBody, { card: value.value, readOnly, nowIso: NOW }));
// Подписи кнопок действий (`data-slot`). «?» и «Убрать контакт» открывают всплывающее; заголовок группы сворачивает список.
const buttons = (html) => [...html.matchAll(/<button([^>]*data-slot="[^"]+"[^>]*)>([\s\S]*?)<\/button>/g)]
  .filter(([, attributes]) => !attributes.includes('data-slot="popover-trigger"'))
  .map(([, attributes, inner]) => /aria-label="([^"]+)"/.exec(attributes)?.[1] ?? inner.replace(/<[^>]+>/g, ""));
const pending = (over) => ({ id: id(6), channel: "email", kind: "offer", status: "draft", subject: "Тема", body: "Текст", author: "staff", refusal: null, ...over });
const chat = (n, label, over = {}) => ({ conversationId: id(n), channel: "whatsapp", label, linked: true, leadStage: null, lastInboundMessageId: id(9), ...over });

const openLinks = (html) => [...html.matchAll(/href="\/partners\?partner=([0-9a-f-]+)"/g)].map((match) => match[1]);
// Красные (главные) действия на экране: вариант кнопки по умолчанию.
const red = (html) => [...html.matchAll(/<(?:button|a)[^>]*data-variant="default"[^>]*>([\s\S]*?)<\/(?:button|a)>/g)].map((match) => match[1].replace(/<[^>]+>/g, ""));

test("the list starts with who waits for a person, then the rest in stage order; the open one is marked", () => {
  const html = render({});
  assert.deepEqual(openLinks(html), [id(2), id(3), id(4)], "a reply to answer before found, found before declined");
  assert.match(html, /<a href="\/partners\?partner=20000000[^"]*" aria-current="true"/);
});

test("the queue is ordered by the next step and every partner is listed once", () => {
  const partners = [row(3, { reminderDue: true }), row(4, { awaitingUs: true }), row(5, { pending: "draft", awaitingUs: true }),
    row(6, { pending: "approved" }), row(7, { awaitingUs: true, doNotContact: true })];
  assert.deepEqual(partners.map(b2bTodo), ["remind", "reply", "approve", "send", null], "«Не писать» asks for nothing");
  const [queue, rest] = b2bGroups(partners);
  assert.deepEqual(queue.partners.map((partner) => partner.id), [id(6), id(5), id(4), id(3)]);
  assert.deepEqual(rest.partners.map((partner) => partner.id), [id(7)]);
  assert.equal(b2bFirstPartnerId(partners), id(6), "the page opens on the first step to take");
  assert.equal(b2bFirstPartnerId([]), null);
});

test("a new message starts as what the thread asks for", () => {
  const item = (direction) => ({ direction });
  assert.equal(b2bNextMessageKind([]), "offer");
  assert.equal(b2bNextMessageKind([item("out"), item("internal")]), "reminder");
  assert.equal(b2bNextMessageKind([item("out"), item("in"), item("internal")]), "reply", "a note is not the last word");
});

test("read-only view writes nothing: the only button opens the card, and the card has none", () => {
  const value = card({ pending: pending({ status: "approved" }),
    chats: [chat(7, "+996000000007", { linked: false, leadStage: "new", lastInboundMessageId: null })] });
  const html = render({ readOnly: true, card: value });
  assert.deepEqual(buttons(html), ["О партнёре"]);
  assert.deepEqual(buttons(details(value, true)), []);
  assert.equal(details(value, true).includes("Убрать контакт"), false);
  assert.equal(details(value).includes("Убрать контакт"), true);
  assert.equal(html.includes("<select"), false, "the stage is a word, not a control");
  assert.equal(/mailto:info@example.com\?/.test(html), false, "no ready letter in read-only mode");
});

test("«Не писать» removes composing and offers to lift the mark; an unsafe source link is not followed", () => {
  const open = render({});
  const stopped = render({ card: card({}, { doNotContact: true, doNotContactReason: "asked" }) });
  assert.equal(buttons(open).includes("Написать"), true);
  assert.equal(buttons(stopped).includes("Написать"), false);
  assert.equal(buttons(stopped).includes("Разрешить писать"), true);
  assert.equal(details(card()).includes("javascript:"), false);
  assert.match(details(card()), /href="https:\/\/example.com\/"/);
});

test("a reminder is written by mail even when there is a chat", () => {
  const feed = [{ id: id(6), at: NOW, channel: "whatsapp", direction: "out", kind: null, subject: null, body: "Ждём вас", author: "staff", conversationId: id(7), chatLabel: null }];
  const { PartnerConversation } = load("src/components/staff/partners-next/PartnerConversation.tsx");
  const find = (node) => !node || typeof node !== "object" ? null : Array.isArray(node) ? node.map(find).find(Boolean)
    : node.props?.kind && node.props?.channel ? node.props : find(node.props?.children);
  const dock = (items) => find(PartnerConversation({ card: card({ feed: items, chats: [chat(7, "+996000000007")] }).value, readOnly: false, nowIso: NOW }));
  assert.deepEqual([dock(feed).kind, dock(feed).channel], ["reminder", "email"]);
  assert.deepEqual([dock([{ ...feed[0], direction: "in" }]).kind, dock([{ ...feed[0], direction: "in" }]).channel], ["reply", "whatsapp"]);
});

test("one red action at a time: the next step of the letter, otherwise writing", () => {
  assert.deepEqual(red(render({})), ["Написать"]);
  assert.deepEqual(red(render({ card: card({ pending: pending() }) })), ["Одобрить"]);
  assert.deepEqual(red(render({ card: card({ pending: pending({ status: "approved" }) }) })), ["Открыть письмо"]);
});

test("email: a draft is approved first; an approved letter opens in the person's own mail", () => {
  const draft = render({ card: card({ pending: pending() }) });
  assert.equal(/href="mailto:info@example.com\?subject=/.test(draft), false);
  const approved = render({ card: card({ pending: pending({ status: "approved" }) }) });
  assert.match(approved, /href="mailto:info@example.com\?subject=/);
});

test("a refusal known in advance disables approving and sending", () => {
  const chats = [chat(7, "+996000000007")];
  const reply = pending({ channel: "whatsapp", kind: "reply" });
  const refused = render({ card: card({ chats, pending: { ...reply, refusal: "daily_limit" } }) });
  assert.match(refused, /<button[^>]*data-slot[^>]*disabled=""/);
  const allowed = render({ card: card({ chats, pending: reply }) });
  assert.equal(/<button[^>]*data-slot[^>]*disabled=""/.test(allowed), false);
});

test("a chat answer says which number it goes to; with two numbers a person picks", () => {
  const reply = pending({ channel: "whatsapp", kind: "reply" });
  const one = render({ card: card({ chats: [chat(7, "+996000000007")], pending: reply }) });
  assert.match(one, /чат WhatsApp \+996000000007/);
  assert.equal(one.includes("Уйдёт в чат\""), false, "one number: nothing to pick");
  const two = render({ card: card({ chats: [chat(8, "+996000000008"), chat(7, "+996000000007")], pending: reply }) });
  assert.match(two, /<select[^>]*aria-label="Уйдёт в чат"[^>]*>[\s\S]*\+996000000008[\s\S]*\+996000000007/);
  const none = render({ card: card({ chats: [chat(7, "+996000000007", { linked: false })], pending: reply }) });
  assert.match(none, /<button[^>]*data-slot[^>]*disabled=""/, "nothing to send into");
  const clientCard = card({ chats: [chat(7, "+996000000007", { excluded: true })], pending: reply });
  const client = render({ card: clientCard });
  assert.match(details(clientCard), /клиент: его сообщений здесь нет/);
  assert.match(client, /<button[^>]*data-slot[^>]*disabled=""/, "a client's chat is not a partner reply target");
  const approved = render({ card: card({ chats: [chat(7, "+996000000007")], pending: { ...reply, status: "approved" } }) });
  assert.match(approved, />Отправить в чат</);
  assert.match(approved, />Уже отправлено</, "an unclear outcome can be recorded without sending again");
});

test("a chat not yet linked asks a person at once; a linked one is only in the card", () => {
  const unclaimed = card({ chats: [chat(7, "+996000000007", { linked: false })] });
  assert.equal(buttons(render({ card: unclaimed })).includes("Это партнёр"), true);
  assert.equal(details(unclaimed).includes("+996000000007"), false);
  const linked = card({ chats: [chat(7, "+996000000007")] });
  assert.equal(render({ card: linked }).includes("+996000000007"), false);
  assert.equal(details(linked).includes("+996000000007"), true);
});

test("honest states: nothing loaded, no partners, a missing card", () => {
  assert.equal(render({ board: { status: "unavailable" }, card: null, selectedId: null }).includes("Организация"), false);
  assert.equal(buttons(render({ board: { status: "ready", value: { newToday: 0, newLimit: 10, partners: [] } }, card: null, selectedId: null })).length >= 1, true);
  assert.equal(render({ card: { status: "missing" } }).includes("info@example.com"), false);
});

const AGENT = { ready: true, note: null };
const hasField = (html) => html.includes('data-testid="v3-partner-command"');

test("the agent field sits under the list, adds no second red action and is gone in read-only view", () => {
  const html = render({ agent: AGENT });
  assert.equal(hasField(html), true);
  assert.deepEqual(red(html), ["Написать"]);
  assert.equal(hasField(render({ agent: AGENT, readOnly: true })), false);
  assert.equal(hasField(render({})), false, "no agent to ask, no field");
});

test("with no partners yet the field is still there and a blocked agent says why", () => {
  const none = { board: { status: "ready", value: { newToday: 0, newLimit: 10, partners: [] } }, card: null, selectedId: null };
  const html = render({ ...none, agent: AGENT });
  assert.equal(hasField(html), true);
  assert.deepEqual(red(html), ["Добавить партнёра"]);
  assert.match(render({ ...none, agent: { ready: false, note: "Агент выключен." } }), /<span role="status">Агент выключен\.<\/span>/);
  assert.equal(hasField(render({ board: { status: "unavailable" }, card: null, selectedId: null, agent: AGENT })), false);
});

test("the command is general unless the person ticks the open partner", () => {
  const html = render({ agent: AGENT });
  assert.match(html, /<button[^>]*role="checkbox"[^>]*aria-checked="false"/);
  assert.match(html, /Про партнёра: Организация 2/);
});

test("the partner's id in a command reaches the agent but is never shown to people", () => {
  const { withAiAgentPartner } = load("src/lib/ai-agents/partner-context.ts");
  const { conversationPrompt, runTextPreview, aiAgentConsoleRestore } = load("src/lib/v3/ai-agents-view.ts");
  const stored = withAiAgentPartner(id(2), "Напиши им про даты");
  assert.ok(stored.includes(id(2)));
  assert.equal(conversationPrompt({ promptPreview: stored }), "Напиши им про даты");
  assert.equal(runTextPreview(stored), "Напиши им про даты");
  const restored = aiAgentConsoleRestore({ id: id(7), status: "completed", startedAt: NOW, endedAt: NOW, promptPreview: stored, summary: null, errorCode: null, errorMessage: null });
  assert.deepEqual(restored.seed.map((event) => event.text), ["Напиши им про даты"]);
});
