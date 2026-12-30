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
const id = (n) => `${n}0000000-0000-4000-8000-000000000001`;
const NOW = "2026-12-31T06:00:00.000Z";

const row = (n, over = {}) => ({
  id: id(n), name: `Организация ${n}`, kind: "school", city: "Бишкек", stage: "found", priority: "normal", doNotContact: false,
  pending: null, awaitingUs: false, reminderDue: false, ...over,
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
// Кнопки действий — из общего набора (`data-slot`); «?» в шапке — всплывающая подсказка, а не действие.
const buttons = (html) => (html.match(/<button[^>]*data-slot="[^"]+"[^>]*>/g) ?? []).filter((tag) => !tag.includes('data-slot="popover-trigger"'));
const pending = (over) => ({ id: id(6), channel: "email", kind: "offer", status: "draft", subject: "Тема", body: "Текст", author: "staff", refusal: null, ...over });
const chat = (n, label, over = {}) => ({ conversationId: id(n), channel: "whatsapp", label, linked: true, leadStage: null, lastInboundMessageId: id(9), ...over });

test("the list groups partners by stage in stage order and links each card", () => {
  const html = render({});
  const links = [...html.matchAll(/href="\/partners\?partner=([0-9a-f-]+)"/g)].map((match) => match[1]);
  assert.deepEqual(links, [id(3), id(2), id(4)], "found before replied before declined");
  assert.match(html, /<a href="\/partners\?partner=20000000[^"]*" aria-current="true"/, "the open card is marked in the list");
});

test("read-only view writes nothing: the only button opens the journal", () => {
  const html = render({ readOnly: true, card: card({ pending: pending({ status: "approved" }),
    chats: [chat(7, "+996000000007", { linked: false, leadStage: "new", lastInboundMessageId: null })] }) });
  assert.deepEqual(buttons(html).map((tag) => /data-slot="([^"]+)"/.exec(tag)[1]), ["sheet-trigger"]);
  assert.equal(html.includes("Убрать контакт"), false);
  assert.equal(/mailto:info@example.com\?/.test(html), false, "no ready letter in read-only mode");
});

test("«Не писать» removes composing; an unsafe source link is not followed", () => {
  const open = render({});
  const stopped = render({ card: card({}, { doNotContact: true, doNotContactReason: "asked" }) });
  assert.equal(buttons(stopped).length, buttons(open).length - 1);
  assert.equal(open.includes("javascript:"), false);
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
  assert.match(refused, /<button[^>]*disabled=""/);
  const allowed = render({ card: card({ chats, pending: reply }) });
  assert.equal(/<button[^>]*disabled=""/.test(allowed), false);
});

test("a chat answer says which number it goes to; with two numbers a person picks", () => {
  const reply = pending({ channel: "whatsapp", kind: "reply" });
  const one = render({ card: card({ chats: [chat(7, "+996000000007")], pending: reply }) });
  assert.match(one, /Уйдёт в чат \+996000000007/);
  assert.equal(one.includes("<select"), false);
  const two = render({ card: card({ chats: [chat(8, "+996000000008"), chat(7, "+996000000007")], pending: reply }) });
  assert.match(two, /<select[^>]*>[\s\S]*\+996000000008[\s\S]*\+996000000007/);
  const none = render({ card: card({ chats: [chat(7, "+996000000007", { linked: false })], pending: reply }) });
  assert.match(none, /<button[^>]*disabled=""/, "nothing to send into");
  const client = render({ card: card({ chats: [chat(7, "+996000000007", { excluded: true })], pending: reply }) });
  assert.match(client, /клиент: его сообщений здесь нет/);
  assert.match(client, /<button[^>]*disabled=""/, "a client's chat is not a partner reply target");
  const approved = render({ card: card({ chats: [chat(7, "+996000000007")], pending: { ...reply, status: "approved" } }) });
  assert.match(approved, />Отправить в чат</);
  assert.match(approved, />Уже отправлено</, "an unclear outcome can be recorded without sending again");
});

test("honest states: nothing loaded, no partners, a missing card", () => {
  assert.equal(render({ board: { status: "unavailable" }, card: null, selectedId: null }).includes("Организация"), false);
  assert.equal(buttons(render({ board: { status: "ready", value: { newToday: 0, newLimit: 10, partners: [] } }, card: null, selectedId: null })).length >= 1, true);
  assert.equal(render({ card: { status: "missing" } }).includes("info@example.com"), false);
});
