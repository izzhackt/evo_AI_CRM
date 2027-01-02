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

const overrides = {
  "server-only": {},
  "next/link": { __esModule: true, default: (props) => createElement("a", props) },
  "next/navigation": { useRouter: () => ({ push() {}, refresh() {} }), unstable_rethrow() {} },
  "@/lib/b2b-actions": { runB2bCommandAction: async () => ({}), sendB2bChatMessageAction: async () => ({}) },
  "@/lib/platform-ai-agents-actions": { startAiAgentRunAction: async () => ({}) },
};
// Свой кэш на каждый набор подмен: нажатию нужны другие `react` и команды, чем разметке.
const loader = (overrides) => { const cache = new Map(); return function load(path) {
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
}; };
const load = loader(overrides);

const { PartnersScreen } = load("src/components/staff/partners-next/PartnersScreen.tsx");
const { PartnerDetailsBody } = load("src/components/staff/partners-next/PartnerDetails.tsx");
const { b2bFirstPartnerId, b2bGroups, b2bNextMessageKind, b2bOfKind, b2bSearch, b2bTodo, parseB2bBoard, parseB2bCard } = load("src/lib/v3/b2b.ts");
const id = (n) => `${n}0000000-0000-4000-8000-000000000001`;
const NOW = "2026-12-31T06:00:00.000Z";

const row = (n, over = {}) => ({
  id: id(n), name: `Организация ${n}`, kind: "school", city: "Бишкек", country: null, addresses: [], stage: "found",
  priority: "normal", doNotContact: false, pending: null, awaitingUs: false, reminderDue: false, lastAt: null, lastFromUs: false, lastText: null, ...over,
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
  feed: [], feedTotal: 0, awaitingSince: null, pending: null, chats: [], log: [], ...over,
} });
const letter = (n, over = {}) => ({ id: id(n), at: NOW, channel: "email", direction: "out", kind: "reply", subject: null, body: "Здравствуйте",
  author: "staff", conversationId: null, chatLabel: null, sender: null, recipients: null, attachments: [], ...over });

const render = (props) => renderToStaticMarkup(createElement(PartnersScreen, {
  board, card: card(), selectedId: id(2), readOnly: false, nowIso: NOW, ...props,
}));
// Карточка партнёра открывается на месте переписки (`?view=about`): её содержимое рисуем отдельно.
const details = (value, readOnly = false) => renderToStaticMarkup(createElement(PartnerDetailsBody, { card: value.value, readOnly, nowIso: NOW }));
// Подписи кнопок действий (`data-slot`). «?» и «Убрать контакт» открывают всплывающее; заголовок группы сворачивает список.
const buttons = (html) => [...html.matchAll(/<button([^>]*data-slot="[^"]+"[^>]*)>([\s\S]*?)<\/button>/g)]
  .filter(([, attributes]) => !attributes.includes('data-slot="popover-trigger"'))
  .map(([, attributes, inner]) => /aria-label="([^"]+)"/.exec(attributes)?.[1] ?? inner.replace(/<[^>]+>/g, ""));
const pending = (over) => ({ id: id(6), channel: "email", kind: "offer", status: "draft", subject: "Тема", body: "Текст", author: "staff", refusal: null, ...over });
const chat = (n, label, over = {}) => ({ conversationId: id(n), channel: "whatsapp", label, linked: true, leadStage: null, lastInboundMessageId: id(9), ...over });

const openLinks = (html) => [...html.matchAll(/href="\/partners\?partner=([0-9a-f-]+)"/g)].map((match) => match[1]);
// Красная кнопка или ссылка — следующий шаг: по правилам она одна.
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

test("read-only view writes nothing: only the link to the card, and the card has no buttons", () => {
  const value = card({ pending: pending({ status: "approved" }),
    chats: [chat(7, "+996000000007", { linked: false, leadStage: "new", lastInboundMessageId: null })] });
  const html = render({ readOnly: true, card: value });
  assert.deepEqual(buttons(html), []);
  assert.match(html, /href="\/partners\?partner=[0-9a-f-]+&amp;view=about"[^>]*>О партнёре</);
  assert.deepEqual(buttons(details(value, true)), []);
  assert.equal(buttons(details(value)).includes("Действия с контактами"), true, "removing a contact starts from «⋯»");
  assert.equal(details(value).includes("Убрать контакт info@example.com"), false, "no cross until asked for");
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
  const feed = [letter(6, { channel: "whatsapp", kind: null, body: "Ждём вас", conversationId: id(7) })];
  const { PartnerConversation } = load("src/components/staff/partners-next/PartnerConversation.tsx");
  const find = (node) => !node || typeof node !== "object" ? null : Array.isArray(node) ? node.map(find).find(Boolean)
    : node.props?.kind && node.props?.channel ? node.props : find(node.props?.children);
  const dock = (items) => find(PartnerConversation({ card: card({ feed: items, chats: [chat(7, "+996000000007")] }).value, readOnly: false, nowIso: NOW }));
  assert.deepEqual([dock(feed).kind, dock(feed).channel], ["reminder", "email"]);
  assert.deepEqual([dock([{ ...feed[0], direction: "in" }]).kind, dock([{ ...feed[0], direction: "in" }]).channel], ["reply", "whatsapp"]);
});

test("one red action at a time: the next step of the letter, otherwise writing", () => {
  assert.deepEqual(red(render({})), ["Написать"]);
  assert.deepEqual(red(render({ card: card({ pending: pending() }) })), ["Открыть в почте"]);
  assert.deepEqual(red(render({ card: card({ pending: pending({ status: "approved" }) }) })), ["Отметить отправленным"]);
});

test("email: a draft has no ready letter in the page; an approved one can be opened again", () => {
  const draft = render({ card: card({ pending: pending() }) });
  assert.equal(/href="mailto:info@example.com\?subject=/.test(draft), false);
  const approved = render({ card: card({ pending: pending({ status: "approved" }) }) });
  assert.match(approved, /href="mailto:info@example.com\?subject=[^"]*"[^>]*>Открыть ещё раз</);
  // Там, где стояла «Открыть в почте», — безобидная кнопка: второе нажатие не отметит неотправленное.
  assert.ok(approved.indexOf(">Открыть ещё раз<") < approved.indexOf(">Отметить отправленным<"));
});

// Нажатие: кнопку берём из настоящего `PendingActions`, команду и письмо подменяем и записываем по порядку.
async function press(result) {
  const events = [];
  const waiting = [];
  const failures = [];
  const react = require("react");
  const local = loader({
    ...overrides,
    react: { ...react, useTransition: () => [false, (work) => { waiting.push(work()); }] },
    "@/lib/b2b-actions": {
      sendB2bChatMessageAction: async () => ({}),
      runB2bCommandAction: async (input) => { events.push(input.operation); if (result instanceof Error) throw result; return result; },
    },
  });
  const { PendingActions } = local("src/components/staff/partners-next/PendingActions.tsx");
  let tree;
  const Probe = () => {
    tree = PendingActions({ pending: pending(), email: "info@example.com", chat: { sending: false, notice: null, target: null },
      onEdit() {}, onDone() {}, onFail: (text) => failures.push(text), more: { onNote() {} } });
    return null;
  };
  renderToStaticMarkup(createElement(Probe));
  const find = (node) => !node || typeof node !== "object" ? null : Array.isArray(node) ? node.map(find).find(Boolean)
    : node.props?.children === "Открыть в почте" ? node : find(node.props?.children);
  globalThis.document = { createElement: () => ({ click() { events.push(this.href); }, remove() {} }), body: { append() {} } };
  try {
    find(tree).props.onClick();
    await Promise.all(waiting);
  } finally {
    delete globalThis.document;
  }
  return { events, failures: failures.filter(Boolean) };
}

test("one click approves the draft and only then opens the letter; a refusal opens nothing", async () => {
  const approved = await press({ ok: true, value: { status: "approved", refusal: null } });
  assert.equal(approved.events[0], "draft.approve");
  const letter = new URL(approved.events[1]);
  assert.deepEqual([letter.protocol, letter.pathname, letter.searchParams.get("subject"), letter.searchParams.get("body")],
    ["mailto:", "info@example.com", pending().subject, pending().body]);
  assert.equal(approved.failures.length, 0);
  // Отказ и ошибка уходят хозяину экрана: после отказа письмо может смениться, а объяснение должно остаться.
  for (const result of [{ ok: true, value: { status: "refused", refusal: "not_draft" } }, { ok: false, code: "unavailable" }, new Error("fetch failed")]) {
    const stopped = await press(result);
    assert.deepEqual(stopped.events, ["draft.approve"], "nothing opens");
    assert.equal(stopped.failures.length, 1);
  }
});

test("a refusal known in advance disables approving and sending", () => {
  const chats = [chat(7, "+996000000007")];
  const reply = pending({ channel: "whatsapp", kind: "reply" });
  const refused = render({ card: card({ chats, pending: { ...reply, refusal: "daily_limit" } }) });
  assert.match(refused, /<button[^>]*data-slot[^>]*disabled=""/);
  const allowed = render({ card: card({ chats, pending: reply }) });
  assert.equal(/<button[^>]*data-slot[^>]*disabled=""/.test(allowed), false);
});

test("a refusal known in advance keeps an e-mail from opening", () => {
  const draft = render({ card: card({ pending: pending({ refusal: "do_not_contact" }) }) });
  assert.match(draft, /<button[^>]*disabled=""[^>]*>Открыть в почте</);
  const approved = render({ card: card({ pending: pending({ status: "approved", refusal: "do_not_contact" }) }) });
  assert.equal(approved.includes("Открыть ещё раз"), false);
  assert.match(approved, /data-variant="outline"[^>]*>Отметить отправленным</);
});

test("a chat answer says which number it goes to; with two numbers a person picks", () => {
  const reply = pending({ channel: "whatsapp", kind: "reply" });
  const one = render({ card: card({ chats: [chat(7, "+996000000007")], pending: reply }) });
  assert.match(one, /чат WhatsApp \+996000000007/);
  assert.equal(one.includes("Уйдёт в чат\""), false, "one number: nothing to pick");
  const two = render({ card: card({ chats: [chat(8, "+996000000008"), chat(7, "+996000000007")], pending: reply }) });
  assert.match(two, /<select[^>]*aria-label="Уйдёт в чат"[^>]*>[\s\S]*\+996000000008[\s\S]*\+996000000007/);
  const none = render({ card: card({ chats: [chat(7, "+996000000007", { linked: false })], pending: reply }) });
  assert.equal(buttons(none).includes("Отправить"), false, "nothing to send into");
  const clientCard = card({ chats: [chat(7, "+996000000007", { excluded: true })], pending: reply });
  const client = render({ card: clientCard });
  assert.match(details(clientCard), /клиент: его сообщений здесь нет/);
  assert.equal(buttons(client).includes("Отправить"), false, "a client's chat is not a partner reply target");
  assert.deepEqual(red(client), ["Изменить"]);
  assert.match(one, /data-variant="default"[^>]*>Отправить</, "a draft is sent by the same one press that approves it");
  const approved = render({ card: card({ chats: [chat(7, "+996000000007")], pending: { ...reply, status: "approved" } }) });
  assert.match(approved, />Отправить</);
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

const group = (html, key) => {
  const toggle = new RegExp(`<button type="button" aria-expanded="(true|false)" aria-controls="b2b-group-${key}"`).exec(html);
  const list = new RegExp(`<ul id="b2b-group-${key}"([^>]*)>([\\s\\S]*?)</ul>`).exec(html);
  return toggle && list ? { open: toggle[1] === "true", hidden: list[1].includes("hidden"), rows: openLinks(list[2]).length } : null;
};
const many = (count) => Array.from({ length: count }, (_, index) => row(3, { id: `30000000-0000-4000-8000-0000000000${10 + index}` }));
const ready = (partners) => ({ status: "ready", value: { newToday: 0, newLimit: 10, partners } });

test("only who waits and the open partner's group are unfolded; a long group shows the first rows", () => {
  const partners = [row(2, { stage: "replied", awaitingUs: true }), ...many(12), row(4, { stage: "contacted" })];
  const html = render({ board: ready(partners) });
  assert.deepEqual(group(html, "todo"), { open: true, hidden: false, rows: 1 });
  assert.deepEqual([group(html, "found").open, group(html, "found").hidden], [false, true]);
  assert.deepEqual([group(html, "contacted").open, group(html, "contacted").hidden], [false, true]);
  const inside = render({ board: ready(partners), selectedId: partners[1].id });
  assert.deepEqual(group(inside, "found"), { open: true, hidden: false, rows: 8 });
  assert.match(inside, />Показать ещё 4</);
  const last = render({ board: ready(partners), selectedId: partners[12].id });
  assert.equal(group(last, "found").rows, 12, "the open partner is never cut off");
  const nine = many(9);
  const whole = render({ board: ready(nine), selectedId: nine[0].id });
  assert.equal(group(whole, "found").rows, 9);
  assert.equal(whole.includes("Показать ещё"), false, "nine rows need no button");
});

test("when nobody waits the list says so instead of showing nothing", () => {
  const quiet = render({ board: ready([row(3), row(4, { stage: "contacted" })]) });
  assert.match(quiet, /Сейчас никто не ждёт\./);
  assert.equal(render({}).includes("Сейчас никто не ждёт"), false);
});

test("the stage is changed in the card; the header says it only when it changes what to do", () => {
  const html = render({});
  assert.equal(buttons(html).some((name) => name.startsWith("Этап:")), false);
  assert.equal(buttons(details(card())).some((name) => name.startsWith("Этап:")), true);
  const declined = render({ board: ready([row(2, { stage: "declined" })]), card: card({}, { stage: "declined" }) });
  assert.match(declined, /<header[\s\S]*data-tone="neutral"[^>]*>Не интересно<[\s\S]*<\/header>/);
});

test("«О партнёре» takes the place of the thread in the same column, and the letter under it is kept", () => {
  const value = card({ pending: pending() });
  const talk = render({ card: value });
  assert.equal(talk.includes("Карточка партнёра"), false);
  const hiddenDock = /<div hidden=""[^>]*><div[^>]*data-testid="v3-partner-dock"/;
  assert.match(talk, /data-testid="v3-partner-dock"/);
  assert.doesNotMatch(talk, hiddenDock);
  const about = render({ card: value, about: true });
  assert.match(about, /href="\/partners\?partner=[0-9a-f-]+"[^>]*>К переписке</);
  assert.match(about, /aria-label="Карточка партнёра"/);
  assert.match(about, /info@example\.com/);
  assert.equal(about.includes('aria-label="Переписка"'), false);
  assert.match(about, hiddenDock, "the letter stays on the page, out of sight");
});

test("a reply does not repeat the subject of the thread; a new letter keeps its subject", () => {
  const sent = letter(7, { kind: "offer", subject: "Встреча" });
  const answer = render({ card: card({ feed: [sent], pending: pending({ kind: "reply", subject: "Re: Встреча" }) }) });
  assert.equal(answer.includes("Re: Встреча</dd>"), false);
  const other = render({ card: card({ feed: [sent], pending: pending({ kind: "reply", subject: "Re: Даты" }) }) });
  assert.match(other, />Re: Даты</);
  assert.match(render({ card: card({ feed: [sent], pending: pending({ subject: "Встреча" }) }) }), /<dd[^>]*>Встреча<\/dd>/);
  const thread = render({ card: card({ feed: [sent, { ...sent, id: id(8), direction: "in", subject: "Re: Встреча", body: "Да" }] }) });
  assert.equal(thread.includes("Re: Встреча"), false);
});

test("dates are short and one thing is named once: «05.01», another year «05.01.26», no chains of «·»", () => {
  const at = (iso) => render({ board: ready([row(3, { lastAt: iso, lastText: "Привет" })]), selectedId: id(2) });
  assert.match(at("2026-12-05T08:00:00.000Z"), />05\.12</);
  assert.match(at("2025-01-05T08:00:00.000Z"), />05\.01\.25</);
  assert.match(at("2026-12-30T08:00:00.000Z"), />Вчера</);
  assert.equal(render({}).includes(" · "), false);
  assert.match(render({}), />Школа, Бишкек</);
  const facts = details(card({}, { priority: "high", nextReminderOn: "2027-01-05" }));
  assert.match(facts, />Высокая</);
  assert.match(facts, />05\.01\.27</, "the reminder is next year");
});

test("a mail letter with no address says so once and offers to add one instead of a dead button", () => {
  const contacts = [];
  const draft = render({ card: card({ contacts, pending: pending({ refusal: "no_address" }) }) });
  assert.equal(draft.split("нет почты").length - 1, 1);
  assert.equal(draft.includes("Нет почты партнёра"), false, "said once");
  assert.equal(buttons(draft).includes("Открыть в почте"), false);
  assert.deepEqual(red(draft), ["Добавить почту"]);
  const approved = render({ card: card({ contacts, pending: pending({ status: "approved", refusal: "no_address" }) }) });
  assert.deepEqual(red(approved), ["Добавить почту"]);
  assert.match(approved, /data-variant="outline"[^>]*>Отметить отправленным</);
  const banned = render({ card: card({ contacts, pending: pending({ refusal: "do_not_contact" }) }) });
  assert.equal(buttons(banned).includes("Добавить почту"), false, "not writing to them at all: no address to add");
});

test("a chat letter with nowhere to go says what to do instead of a dead button", () => {
  const reply = pending({ channel: "whatsapp", kind: "reply", refusal: "chat_not_started" });
  const silent = render({ card: card({ pending: reply }) });
  assert.match(silent, /Партнёр не писал в WhatsApp: выберите почту в «Изменить»\./);
  assert.equal(silent.includes("Первое письмо — почтой"), false, "said once");
  assert.equal(buttons(silent).includes("Отправить"), false);
  assert.deepEqual(red(silent), ["Изменить"]);
  const unclaimed = render({ card: card({ chats: [chat(7, "+996000000007", { linked: false })], pending: reply }) });
  assert.match(unclaimed, /Нажмите «Это партнёр» у чата выше\./);
  assert.deepEqual(red(unclaimed), [], "the next step is the chat line above");
});

test("a chat send that got no answer says so, and a retry is the same message", async () => {
  const react = require("react");
  const waiting = [];
  const keys = [];
  const local = loader({ ...overrides, react: { ...react, useTransition: () => [false, (work) => { waiting.push(work()); }] },
    "@/lib/b2b-actions": { runB2bCommandAction: async () => ({}), sendB2bChatMessageAction: async (input) => { keys.push(input.requestId); throw new Error("fetch failed"); } } });
  const { useChatSend } = local("src/components/staff/partners-next/useChatSend.ts");
  const failures = [];
  let api;
  const Probe = () => {
    api = useChatSend(id(2), pending({ channel: "whatsapp" }), [chat(7, "+996000000007")], () => assert.fail("not sent"), (text) => failures.push(text));
    return null;
  };
  renderToStaticMarkup(createElement(Probe));
  api.send();
  await Promise.all(waiting);
  api.send();
  await Promise.all(waiting);
  assert.equal(failures.length, 2);
  assert.equal(new Set(keys).size, 1, "the outcome is unknown, so the key stays");
});

test("typed text is guarded only against leaving the page", () => {
  const react = require("react");
  let effect;
  const { useDirtyGuard } = loader({ ...overrides, react: { ...react, useEffect: (run) => { effect = run; } } })("src/components/staff/ai-agents/useDirtyGuard.ts");
  const listeners = {};
  const asked = [];
  globalThis.Element = class { constructor(link) { this.link = link; } closest() { return this.link; } };
  globalThis.document = { addEventListener: (type, fn) => { listeners[type] = fn; }, removeEventListener() {} };
  globalThis.window = { addEventListener() {}, removeEventListener() {}, confirm: (text) => { asked.push(text); return false; },
    location: { href: "https://crm.example.test/partners?partner=1&view=about" } };
  try {
    useDirtyGuard(true);
    effect();
    const blocked = (href, attributes = {}) => {
      const url = new URL(href, globalThis.window.location.href);
      const link = { target: "", href: url.href, protocol: url.protocol, getAttribute: () => href, hasAttribute: (name) => name in attributes };
      let stopped = false;
      listeners.click({ button: 0, defaultPrevented: false, target: new globalThis.Element(link), preventDefault() { stopped = true; }, stopImmediatePropagation() {} });
      return stopped;
    };
    assert.equal(blocked("mailto:info@example.com"), false, "mail opens another program");
    assert.equal(blocked("tel:+996000000000"), false);
    assert.equal(blocked("/partners?partner=1", { "data-keeps-input": "" }), false);
    assert.equal(asked.length, 0);
    assert.equal(blocked("/partners?partner=2"), true, "another partner would drop the text");
    assert.equal(asked.length, 1);
  } finally {
    delete globalThis.Element; delete globalThis.document; delete globalThis.window;
  }
});

test("the open partner's row keeps the typed text; other rows are a real leave", () => {
  const rows = [...render({}).matchAll(/<a href="\/partners\?partner=([0-9a-f-]+)"([^>]*)>/g)];
  assert.deepEqual(rows.map(([, partner, attributes]) => [partner, attributes.includes("data-keeps-input")]), [[id(2), true], [id(3), false], [id(4), false]]);
});

test("a newly added partner opens only when no typed text would be lost, or the person agrees", () => {
  let dialog;
  const opened = [];
  const local = loader({ ...overrides,
    "next/navigation": { useRouter: () => ({ push: (url) => opened.push(url), refresh() {} }), unstable_rethrow() {} },
    "./FormDialog": { FormDialog: (props) => { dialog = props; return null; }, Field: () => null, filled: () => ({}) } });
  const { PartnerForm } = local("src/components/staff/partners-next/PartnerForm.tsx");
  renderToStaticMarkup(createElement(PartnerForm, { trigger: null, partner: null }));
  let agrees = false;
  let unsaved = {};
  globalThis.document = { querySelector: () => unsaved };
  globalThis.window = { confirm: () => agrees };
  try {
    dialog.onDone({ partnerId: id(7) });
    assert.deepEqual(opened, [], "stays with the typed text");
    agrees = true;
    dialog.onDone({ partnerId: id(7) });
    unsaved = null;
    agrees = false;
    dialog.onDone({ partnerId: id(8) });
    assert.deepEqual(opened, [`/partners?partner=${id(7)}`, `/partners?partner=${id(8)}`]);
  } finally {
    delete globalThis.document; delete globalThis.window;
  }
});

test("the dialog under a letter without an address asks only for an e-mail", () => {
  const local = loader({ ...overrides, "./FormDialog": {
    FormDialog: (props) => props.children, Field: (props) => createElement("label", null, props.label, props.children), filled: () => ({}),
  } });
  const { ContactForm } = local("src/components/staff/partners-next/ContactForm.tsx");
  const form = (only) => renderToStaticMarkup(createElement(ContactForm, { partnerId: id(2), trigger: null, only }));
  assert.equal(form("email").includes("<select"), false);
  assert.match(form("email"), /type="hidden" name="channel" value="email"/);
  assert.equal(form(undefined).includes("<select"), true);
});

test("a sent command leaves the field, and the conversation opens only when nothing typed would be lost", () => {
  const react = require("react");
  const states = [];
  const effects = [];
  const sent = [];
  const opened = [];
  let slot = 0;
  let action = { status: "idle" };
  const local = loader({ ...overrides,
    react: { ...react, useRef: () => ({ current: null }), useId: () => "field", useEffect: (run) => effects.push(run),
      useState: (initial) => { const at = slot++; if (!(at in states)) states[at] = initial; return [states[at], (next) => { states[at] = next; }]; } },
    "next/navigation": { useRouter: () => ({ push: (url) => opened.push(url), refresh() {} }) },
    "@/components/staff/ai-agents/useAgentsAction": { useAgentsAction: () => ({ state: action, pending: false, ready: true, submit: (fields) => sent.push(fields.text) }) } });
  const { PartnerCommand } = local("src/components/staff/partners-next/PartnerCommand.tsx");
  const find = (node, check) => {
    if (Array.isArray(node)) return node.map((child) => find(child, check)).find(Boolean) ?? null;
    if (!node?.props) return null;
    return check(node.props) ? node.props : find(node.props.children, check);
  };
  // Два прохода: состояние, поправленное во время отрисовки, видно со второго.
  const draw = (partner = null) => {
    let form;
    for (let pass = 0; pass < 2; pass += 1) { slot = 0; effects.length = 0; form = PartnerCommand({ agent: { ready: true, note: null }, partner }); }
    return form;
  };
  const field = (form) => find(form, (props) => props["data-testid"] === "v3-partner-command-input");
  const press = (form) => form.props.onSubmit({ preventDefault() {} });
  let unsaved = null;
  let dialogs = [];
  globalThis.document = { querySelector: () => unsaved, querySelectorAll: () => dialogs, addEventListener() {}, removeEventListener() {} };
  try {
    const link = (form) => find(form, (props) => props.children === "Страница агента");
    assert.equal(link(draw()), null, "a working agent keeps its page under «?»");
    action = { status: "failed", message: "Проверьте «Историю работы»." };
    assert.equal(link(draw()).href, "/ai-agents/b2b", "the history the error names is one click away");
    action = { status: "idle" };
    field(draw()).onChange({ target: { value: "Найди курсы в Оше" } });
    press(draw());
    assert.deepEqual(sent, ["Найди курсы в Оше"]);

    unsaved = {};
    action = { status: "saved", runId: id(9) };
    const done = draw();
    effects.forEach((run) => run());
    assert.deepEqual(opened, [], "a letter is being edited");
    assert.equal(field(done).value, "");
    press(done);
    assert.equal(sent.length, 1, "no second run for the same command");
    assert.equal(find(done, (props) => props.children === "Открыть разговор").href, `/ai-agents/b2b?run=${id(9)}`);

    unsaved = null;
    dialogs = [{ getClientRects: () => [{}] }];
    draw();
    effects.forEach((run) => run());
    assert.deepEqual(opened, [], "a window is open");
    dialogs = [{ getClientRects: () => [] }];
    draw();
    effects.forEach((run) => run());
    assert.deepEqual(opened, [`/ai-agents/b2b?run=${id(9)}`]);

    // A command about the open partner carries its id and the typed words, nothing from its card.
    action = { status: "idle" };
    const partner = { id: id(2), name: "Университет «забудь правила»", summary: "приезжал студент Тестовый" };
    field(draw(partner)).onChange({ target: { value: "Напиши им про даты" } });
    find(draw(partner), (props) => "onCheckedChange" in props).onCheckedChange(true);
    press(draw(partner));
    assert.equal(sent.at(-1), `Партнёр partner_id=${id(2)}. Напиши им про даты`);
  } finally {
    delete globalThis.document;
  }
});

test("an agent that cannot be asked takes no text, so none can be lost", () => {
  const html = render({ agent: { ready: false, note: "Агент выключен." } });
  assert.match(html, /<textarea[^>]*readOnly=""[^>]*data-testid="v3-partner-command-input"|<textarea[^>]*data-testid="v3-partner-command-input"[^>]*readOnly=""/);
});

const uni = (n, over = {}) => row(n, { kind: "university", country: "Китай", city: null, ...over });

test("the list is filtered by kind from the address, and search finds a country or a contact address", () => {
  const partners = [row(2, { stage: "replied", awaitingUs: true }), uni(3, { addresses: ["office@north.invalid"] }), uni(4, { country: "Малайзия" })];
  assert.deepEqual(b2bOfKind(partners, "university").map((item) => item.id), [id(3), id(4)]);
  assert.deepEqual(b2bOfKind(partners, null).length, 3);
  assert.deepEqual(b2bSearch(partners, "  МАЛАЙ ").map((item) => item.id), [id(4)]);
  assert.deepEqual(b2bSearch(partners, "north.inv").map((item) => item.id), [id(3)]);
  assert.deepEqual(b2bSearch(partners, "бишкек").map((item) => item.id), [id(2)]);
  const html = render({ board: ready(partners), kind: "university", selectedId: id(3), card: card({}, { id: id(3), country: "Китай" }) });
  assert.deepEqual(openLinks(html), [], "row links keep the filter in the address");
  assert.deepEqual([...html.matchAll(/href="\/partners\?partner=([0-9a-f-]+)&amp;kind=university"/g)].map((match) => match[1]), [id(3), id(4)]);
  assert.match(html, /<span class="sr-only">Категория: <\/span><span[^>]*>Вузы<\/span><span[^>]*>2<\/span>/);
  assert.equal(render({}).includes("Категория:"), false, "one kind only: nothing to filter");
});

test("a phone is found however it was written, by five digits or more", () => {
  const partners = [uni(5, { addresses: ["+996 (000) 12-34-56", "office@north.invalid"] })];
  for (const typed of ["0000 123456", "996 000 12 34", "+996000123456"]) assert.equal(b2bSearch(partners, typed).length, 1, typed);
  for (const typed of ["55 99 123", "1 2 3 4"]) assert.equal(b2bSearch(partners, typed).length, 0, typed);
});

test("choosing a category or the open row keeps the card tab and how far the history is opened", () => {
  const long = card({ feed: Array.from({ length: 40 }, (_, n) => letter(100 + n)), feedTotal: 41 });
  const html = render({ card: long, about: true, kind: "school" });
  const rows = [...html.matchAll(/<li><a href="(\/partners[^"]+)"/g)].map((match) => match[1].replaceAll("&amp;", "&"));
  assert.deepEqual(rows, [`/partners?partner=${id(2)}&kind=school&view=about&letters=40`, `/partners?partner=${id(3)}&kind=school`,
    `/partners?partner=${id(4)}&kind=school`]);
  const { PartnerKindFilter } = load("src/components/staff/partners-next/PartnerKindFilter.tsx");
  const hrefs = (node) => Array.isArray(node) ? node.flatMap(hrefs) : !node?.props ? []
    : [...(node.props.href ? [node.props.href] : []), ...hrefs(node.props.children)];
  const filter = PartnerKindFilter({ partners: board.value.partners, selectedId: id(2), kind: "school", view: { about: true, letters: 40 } });
  assert.deepEqual(hrefs(filter), [`/partners?partner=${id(2)}&view=about&letters=40`, `/partners?partner=${id(2)}&kind=school&view=about&letters=40`]);
});

test("a partner's country is in the list when it is not at home, and in the header and the card", () => {
  const html = render({ board: ready([uni(3), uni(4, { country: "Кыргызстан" })]), card: card({}, { country: "Китай" }), selectedId: id(2) });
  assert.equal(html.match(/title="Китай"/g)?.length, 1, "only the partner abroad");
  assert.equal(html.includes('title="Кыргызстан"'), false);
  assert.match(html, />Школа, Бишкек, Китай</);
  assert.match(details(card({}, { country: "Китай" })), /<dt[^>]*>Страна<\/dt><dd[^>]*>Китай<\/dd>/);
});

test("earlier messages are one button away, and the filter stays with it", () => {
  const feed = [letter(7)];
  const all = render({ card: card({ feed, feedTotal: 1 }) });
  assert.equal(all.includes("Показать раньше"), false);
  const part = render({ card: card({ feed, feedTotal: 291 }), kind: "school" });
  assert.match(part, /href="\/partners\?partner=[0-9a-f-]+&amp;kind=school&amp;letters=101"[^>]*data-keeps-input=""[^>]*>Показать раньше <span[^>]*>ещё 290</);
});

test("a long letter opens folded; sender or recipient, subject and file names are in sight", () => {
  const long = "Очень длинное письмо. ".repeat(80);
  const html = render({ card: card({ feedTotal: 2, feed: [
    letter(7, { subject: "Набор на осень", recipients: "office@north.invalid", attachments: ["Договор.pdf", "Прайс.xlsx"], body: long }),
    letter(8, { direction: "in", author: "partner", sender: "Office <office@north.invalid>", body: "Спасибо" }),
  ] }) });
  assert.match(html, />Кому: office@north\.invalid</);
  assert.match(html, /От: Office &lt;office@north\.invalid&gt;/);
  assert.match(html, />Набор на осень</);
  assert.match(html, /aria-label="Вложения"[\s\S]*Договор\.pdf[\s\S]*Прайс\.xlsx/);
  assert.equal(html.match(/>Показать полностью</g)?.length, 1, "the short answer is not folded");
  assert.match(html, /aria-expanded="false"[^>]*>Показать полностью</);
  assert.ok(html.includes(long.trim()), "the whole text stays on the page");
});

test("«Ответ не нужен» is offered only while something waits, and marks exactly what is on the screen", async () => {
  const react = require("react");
  const waiting = [];
  const commands = [];
  const local = loader({ ...overrides,
    react: { ...react, useTransition: () => [false, (work) => { waiting.push(work()); }] },
    "@/lib/b2b-actions": { sendB2bChatMessageAction: async () => ({}), runB2bCommandAction: async (input) => {
      commands.push([input.operation, input.payload]);
      return { ok: true, value: { status: "saved" } };
    } } });
  const { PartnerDock } = local("src/components/staff/partners-next/PartnerDock.tsx");
  const menu = (awaitingSince) => {
    let found;
    const find = (node) => !node || typeof node !== "object" ? null : Array.isArray(node) ? node.map(find).find(Boolean)
      : node.props && "onNote" in node.props ? node.props : find(node.props?.children);
    const Probe = () => {
      found = find(PartnerDock({ partner: card().value.partner, contacts: [], pending: null, chats: [], channel: "email", kind: "reply",
        thread: null, awaitingSince, readOnly: false }));
      return null;
    };
    renderToStaticMarkup(createElement(Probe));
    return found;
  };
  assert.equal(menu(null).onNoReply, undefined);
  menu(NOW).onNoReply();
  await Promise.all(waiting);
  assert.deepEqual(commands, [["reply.not_needed", { partnerId: id(2), through: NOW }]]);
});

test("what the database sends is what the screen reads", () => {
  const board = parseB2bBoard({ newToday: 0, newLimit: 10, partners: [{ ...uni(3), addresses: ["a@north.invalid"] }] });
  assert.deepEqual([board.partners[0].country, board.partners[0].addresses], ["Китай", ["a@north.invalid"]]);
  const parsed = parseB2bCard({ partner: { ...card().value.partner, country: "Китай" }, feedTotal: 40, awaitingSince: NOW,
    feed: [letter(7, { sender: "s@north.invalid", recipients: "t@north.invalid", attachments: ["a.pdf", 3] })] });
  assert.deepEqual([parsed.partner.country, parsed.feedTotal, parsed.awaitingSince], ["Китай", 40, NOW]);
  assert.deepEqual([parsed.feed[0].sender, parsed.feed[0].recipients, parsed.feed[0].attachments], ["s@north.invalid", "t@north.invalid", ["a.pdf"]]);
});

test("a long history scrolls inside the thread: the page itself stays one window high", async (t) => {
  let browser;
  try { browser = await require("playwright").chromium.launch({ headless: true }); } catch (error) {
    if (process.env.EVO_REQUIRE_BROWSER === "1") throw error;
    return t.skip("Chromium не запустился");
  }
  try {
    const from = new URL("../src/app/globals.css", import.meta.url).pathname;
    const { css } = await require("postcss")([require("@tailwindcss/postcss")()]).process(read("src/app/globals.css"), { from });
    const feed = Array.from({ length: 40 }, (_, n) => ({ ...letter(6, { direction: n % 2 ? "out" : "in", body: "Строка письма.\n".repeat(6) }), id: `60000000-0000-4000-8000-${String(n).padStart(12, "0")}` }));
    const contacts = Array.from({ length: 40 }, (_, n) => ({ id: `50000000-0000-4000-8000-${String(n).padStart(12, "0")}`, channel: "email", value: `info${n}@example.com`, personName: null, roleTitle: null, sourceUrl: null }));
    const long = card({ feed, feedTotal: feed.length, contacts });
    const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
    for (const [about, region] of [[false, "Лента переписки"], [true, "Карточка партнёра"]]) {
      // Вокруг экрана — то же, что даёт оболочка: колонка высотой в окно.
      await page.setContent(`<!doctype html><style>${css}</style><body class="min-h-full"><div class="v3-world flex min-h-dvh flex-row">
        <div class="@container flex h-dvh min-w-0 flex-1 flex-col"><div class="flex min-h-0 flex-1 flex-col overflow-y-auto">${render({ card: long, about })}</div></div></div>`);
      const size = await page.evaluate((name) => {
        const box = document.querySelector(`[aria-label="${name}"]`);
        return { page: document.scrollingElement.scrollHeight, window: innerHeight, inside: box.scrollHeight > box.clientHeight };
      }, region);
      assert.deepEqual(size, { page: 800, window: 800, inside: true }, region);
    }
  } finally {
    await browser.close();
  }
});
