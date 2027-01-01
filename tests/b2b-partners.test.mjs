// «Партнёры» (B2B): разбор ответов базы, расхождение списков с SQL и серверные действия с поддельным сотрудником и базой.
// Права, лимиты и стоп-слова самой базы проверяет supabase/tests/platform_b2b_partners.sql. Все организации выдуманные.
// node --conditions=react-server --experimental-strip-types --test tests/b2b-partners.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build } from "esbuild";

import {
  B2B_CONTACT_CHANNELS, B2B_KINDS, B2B_LOG_LABELS, B2B_MESSAGE_CHANNELS, B2B_MESSAGE_KINDS, B2B_OPERATIONS, B2B_PRIORITIES,
  B2B_REFUSAL_LABELS, B2B_STAGES, b2bHref, b2bMailto, b2bMailtoAddress, b2bSafeUrl, parseB2bBoard, parseB2bCard,
  parseB2bCommandResult, parseB2bFunnel, parseB2bKind, parseB2bLetters, b2bFunnelColumn, b2bCooperation, b2bLeadPartners,
} from "../src/lib/v3/b2b.ts";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const migrations = root("supabase/migrations");
const migration = (suffix) => readFileSync(join(migrations, readdirSync(migrations).find((name) => name.endsWith(suffix))), "utf8");
const sql = migration("_platform_b2b_partners.sql");
const history = migration("_platform_b2b_history.sql");
const partnerLeads = migration("_platform_b2b_partner_leads.sql");
const id = (n) => `${n}0000000-0000-4000-8000-000000000001`;

/** Значения `CHECK (<column> IN (...))` у колонки таблицы раздела: последнее определение по порядку миграций. */
function allowed(table, column) {
  const body = new RegExp(`CREATE TABLE platform_private\\.${table}\\s*\\(([\\s\\S]*?)\\n\\);`, "u").exec(sql)?.[1];
  assert.ok(body, `table ${table}`);
  const replaced = new RegExp(`ALTER TABLE platform_private\\.${table} ADD CONSTRAINT ${table}_${column}_check CHECK \\(${column} IN\\s*\\(([^)]*)\\)`, "u").exec(history)?.[1];
  const list = replaced ?? new RegExp(`\\b${column}\\s+IN\\s*\\(([^)]*)\\)`, "u").exec(body)?.[1];
  assert.ok(list, `${table}.${column}`);
  return [...list.matchAll(/'([a-z_]+)'/gu)].map((match) => match[1]).sort();
}

test("stages, kinds, priorities and channels match the database checks", () => {
  assert.deepEqual(allowed("b2b_partners", "stage"), [...B2B_STAGES].sort());
  assert.deepEqual(allowed("b2b_partners", "kind"), [...B2B_KINDS].sort());
  assert.deepEqual(allowed("b2b_partners", "priority"), [...B2B_PRIORITIES].sort());
  assert.deepEqual(allowed("b2b_partner_contacts", "channel"), [...B2B_CONTACT_CHANNELS].sort());
  assert.deepEqual(allowed("b2b_messages", "kind"), [...B2B_MESSAGE_KINDS, "note"].sort());
  assert.deepEqual(allowed("b2b_messages", "channel"), [...B2B_MESSAGE_CHANNELS, "phone", "note"].sort());
});

test("every refusal the database can give and every journaled operation has words", () => {
  const refusal = /FUNCTION platform_private\.b2b_refusal\([\s\S]*?\n\$\$;/u.exec(sql)?.[0];
  assert.ok(refusal);
  const codes = [...`${refusal}\n${partnerLeads}`.matchAll(/RETURN '([a-z_]+)'/gu)].map((match) => match[1]);
  assert.ok(codes.length >= 13, codes.join());
  for (const code of codes) assert.ok(B2B_REFUSAL_LABELS[code], code);
  // В названии действия журнала подчёркиваний не бывает (ограничение audit_events).
  for (const operation of B2B_OPERATIONS) assert.ok(B2B_LOG_LABELS[`b2b.${operation.replaceAll("_", ".")}`], operation);
  assert.ok(B2B_LOG_LABELS["b2b.import"]);
  const moved = [...partnerLeads.matchAll(/'(b2b\.lead\.[a-z]+)'/gu)].map((match) => match[1]);
  assert.deepEqual([...new Set(moved)].sort(), ["b2b.lead.add", "b2b.lead.link", "b2b.lead.remove", "b2b.lead.stop"]);
  for (const action of moved) assert.ok(B2B_LOG_LABELS[action], action);
});

test("the board and the card: unknown keys are ignored, broken rows are dropped", () => {
  const partner = { id: id(1), name: "Школа «Пример»", kind: "school", stage: "found", extra: 1, priority: "urgent", pending: "draft",
    lastAt: "2026-12-30T10:00:00Z", lastFromUs: true, lastText: "Здравствуйте!", country: "Китай", addresses: ["a@example.invalid", 7, ""] };
  assert.deepEqual(parseB2bBoard({ newToday: 2, newLimit: 10, more: true, partners: [partner, { ...partner, kind: "bank" }, null] }), {
    newToday: 2, newLimit: 10, partners: [{
      id: id(1), name: "Школа «Пример»", kind: "school", stage: "found", city: null, country: "Китай",
      addresses: ["a@example.invalid"], priority: "normal", doNotContact: false,
      pending: "draft", awaitingUs: false, reminderDue: false,
      lastAt: "2026-12-30T10:00:00Z", lastFromUs: true, lastText: "Здравствуйте!",
    }],
  });
  assert.equal(parseB2bBoard({ partners: "no" }), null);
  assert.equal(parseB2bCard({ partner: { id: "x" } }), null);
  const card = parseB2bCard({
    partner: { id: id(1), name: "Курсы «Пример»", kind: "language_school", stage: "replied", source: "moon" },
    contacts: [{ id: id(2), channel: "email", value: "info@example.com" }, { id: id(3), channel: "fax", value: "1" }],
    feed: [{ id: id(4), at: "2026-12-30T10:00:00Z", channel: "whatsapp", direction: "in", body: "" }, { id: id(5), at: "x", channel: "email", direction: "up", body: "" }],
    pending: { id: id(6), channel: "email", kind: "offer", status: "sent", body: "Текст" },
    chats: [{ conversationId: id(7), channel: "whatsapp", linked: true, excluded: true, leftPartnership: true },
      { conversationId: id(8), channel: "whatsapp", linked: true }],
  });
  assert.equal(card.partner.source, "manual");
  assert.deepEqual(card.contacts.map((item) => item.id), [id(2)]);
  assert.deepEqual(card.feed.map((item) => [item.id, item.author]), [[id(4), "partner"]]);
  assert.deepEqual(card.feed.map((item) => [item.sender, item.recipients, item.attachments]), [[null, null, []]]);
  assert.deepEqual([card.feedTotal, card.awaitingSince, card.partner.country], [1, null, null], "a card without paging fields still reads");
  assert.equal(card.pending, null, "a sent message is not waiting for anyone");
  assert.deepEqual(card.chats.map((chat) => [chat.excluded, chat.leftPartnership]), [[true, true], [false, false]]);
  assert.deepEqual(card.log, []);
  assert.equal(parseB2bCommandResult({ status: "refused", reason: "too_early" }).refusal, "too_early");
  assert.equal(parseB2bCommandResult({ status: "nope" }), null);
  const linked = (extra) => parseB2bCommandResult({ status: "linked", leadClosed: false, leadKept: false, ...extra });
  assert.deepEqual([linked({}).leadNotClosed, linked({ leadNotClosed: true }).leadNotClosed], [false, true]);
});

const funnelRow = (n, extra = {}) => ({ id: id(n), name: `Партнёр ${n}`, kind: "university", country: "Малайзия", stage: "replied", waiting: false, lastAt: "2026-12-20T06:00:00Z", ...extra });

test("the funnel read: unknown keys are ignored, broken rows are dropped", () => {
  assert.deepEqual(parseB2bFunnel({ partners: [funnelRow(1, { extra: 1, country: "" }), funnelRow(2, { kind: "bank" }), null, { id: "x" }] }),
    [{ id: id(1), name: "Партнёр 1", kind: "university", country: null, stage: "replied", waiting: false, lastAt: "2026-12-20T06:00:00Z", leadIds: [] }]);
  assert.equal(parseB2bFunnel({ partners: "no" }), null);
  assert.equal(parseB2bFunnel(null), null);
});

test("the «Сотрудничество» column: waiting first, then the latest; search covers name and country; lead filters hide partners", () => {
  const rows = parseB2bFunnel({ partners: [
    funnelRow(1, { lastAt: "2026-12-01T06:00:00Z" }), funnelRow(2, { lastAt: "2026-12-29T06:00:00Z" }),
    funnelRow(3, { lastAt: null, waiting: true, name: "Вуз Выдуманный" }), funnelRow(4, { lastAt: "2026-11-01T06:00:00Z", waiting: true, country: "Китай" }),
  ] });
  const open = { q: null, due: "all", assignment: "all", owner: null };
  const column = (read, filters = open) => b2bFunnelColumn(read, filters);
  const ready = { status: "ready", value: rows };
  assert.deepEqual(column(ready).map((partner) => partner.id), [id(4), id(3), id(2), id(1)]);
  assert.deepEqual(column(ready, { ...open, q: "  КИТАЙ " }).map((partner) => partner.id), [id(4)]);
  assert.deepEqual(column(ready, { ...open, q: "вуз выд" }).map((partner) => partner.id), [id(3)]);
  assert.deepEqual(column(ready, { ...open, q: "нет такого" }), []);
  for (const filters of [{ due: "today" }, { assignment: "mine" }, { assignment: "unassigned" }, { owner: id(1) }]) {
    assert.equal(column(ready, { ...open, ...filters }), null, JSON.stringify(filters));
  }
  assert.equal(column({ status: "unavailable" }), "failed");
  assert.equal(column({ status: "missing" }), "failed");
  assert.equal(column({ status: "denied" }), null);
  assert.equal(column(null), null, "not allowed to see partners at all");
});

test("a lead and its partner are one card: the partner is not drawn twice, and a waiting one's lead goes first", () => {
  const value = parseB2bFunnel({ partners: [
    funnelRow(1, { waiting: true, leadIds: [id(5), "not-an-id"] }), funnelRow(2, { leadIds: [id(6)] }), funnelRow(3),
  ] });
  assert.deepEqual(value.map((partner) => partner.leadIds), [[id(5)], [id(6)], []]);
  const links = b2bLeadPartners({ status: "ready", value });
  assert.deepEqual(links, { [id(5)]: { partnerId: id(1), waiting: true }, [id(6)]: { partnerId: id(2), waiting: false } });
  assert.deepEqual([b2bLeadPartners({ status: "denied" }), b2bLeadPartners(null)], [{}, {}]);
  const leads = [{ id: id(6), stageKey: "partnership" }, { id: id(7), stageKey: "new" }, { id: id(5), stageKey: "partnership" }];
  const both = b2bCooperation(value, links, leads);
  assert.deepEqual(both.column.map((partner) => partner.id), [id(3)]);
  assert.deepEqual(both.leads.map((lead) => lead.id), [id(5), id(6), id(7)]);
  assert.equal(b2bCooperation(value, links, [leads[1]]).column.length, 3, "a lead not on the board keeps its partner's card");
  assert.deepEqual([b2bCooperation("failed", {}, leads).column, b2bCooperation(null, {}, leads).column], ["failed", null]);
});

test("the address carries the filter, the card and how many messages are shown; junk is ignored", () => {
  assert.equal(b2bHref({}), "/partners");
  assert.equal(b2bHref({ partner: id(1), kind: "university", about: true, letters: 130 }),
    `/partners?partner=${id(1)}&kind=university&view=about&letters=130`);
  assert.equal(b2bHref({ partner: id(1), letters: 30 }), `/partners?partner=${id(1)}`);
  assert.deepEqual([parseB2bKind("government"), parseB2bKind("bank"), parseB2bKind(["school"])], ["government", null, null]);
  assert.deepEqual([undefined, "5", "130", "9999", "1e9", ["200"]].map(parseB2bLetters), [30, 30, 130, 5000, 30, 30]);
});

test("a stored address cannot add a hidden copy to the letter", () => {
  const hostile = "a@school.kg?bcc=x%40evil.example";
  assert.equal(new URL(b2bMailtoAddress(hostile)).search, "");
  assert.equal(new URL(b2bMailto(hostile, "Тема", "Текст")).searchParams.get("bcc"), null);
  assert.equal(b2bMailtoAddress("info@example.com"), "mailto:info@example.com");
});

test("a ready email opens in the person's own mail; only http links are followed", () => {
  const link = b2bMailto("info@example.com", "Поступление в Китай", "Добрый день!\nМы из EVO & Co?");
  assert.ok(link.startsWith("mailto:info@example.com?subject="));
  assert.equal(new URL(link).searchParams.get("body"), "Добрый день!\nМы из EVO & Co?");
  assert.equal(b2bSafeUrl("https://example.com/a"), "https://example.com/a");
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "example.com", null]) assert.equal(b2bSafeUrl(bad), null);
});

const FAKE = "const fake = () => globalThis.__b2b;";
const STUBS = {
  "platform-guards": `${FAKE} export const requirePlatformStaffActor = async () => fake().actor();`,
  "server": `${FAKE} export const createSupabaseServerClient = async () => fake().client();`,
  "platform-provider-actions": `${FAKE} export const sendPlatformWhatsAppMessageAction = async (input) => fake().send(input);`,
  "server-only": "",
};
const dir = mkdtempSync(join(tmpdir(), "b2b-actions-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const bundle = async (entry, name) => {
  await build({
    entryPoints: [root(entry)], outfile: join(dir, name), bundle: true, format: "esm",
    platform: "node", logLevel: "silent",
    plugins: [{
      name: "stubs",
      setup(b) {
        b.onResolve({ filter: /(platform-guards|supabase\/server|platform-provider-actions|^server-only)(\.ts)?$/ },
          (args) => ({ path: args.path.split("/").at(-1).replace(/\.ts$/u, ""), namespace: "stub" }));
        b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: STUBS[args.path], loader: "js" }));
      },
    }],
  });
  return import(pathToFileURL(join(dir, name)).href);
};
// Страница /partners целиком: настоящие права и чтения, поддельные сотрудник и база; экран и агент — заглушки.
const PAGE_STUBS = {
  ...STUBS,
  navigation: `export function redirect(url) { throw Object.assign(new Error("redirect"), { url }); }`,
  PartnersScreen: `export const PartnersScreen = () => null;`,
  "agent-gate": `export const agentGate = () => ({ canRun: true, blockedNote: null });`,
  "next-defaults": `export const nextAgentDefaults = () => ({ hasInstructions: true });`,
  runtime: `export const aiAgentsRuntimeAvailability = () => ({ configured: true });`,
  "ai-agents-source": `${FAKE} export const readAiAgent = async () => { fake().agentReads.push(1); return { status: "available", data: {} }; };`,
};
const bundlePage = async () => {
  await build({
    entryPoints: [root("src/app/(staff)/partners/page.tsx")], outfile: join(dir, "page.mjs"), bundle: true, format: "esm",
    platform: "node", jsx: "automatic", logLevel: "silent",
    plugins: [{
      name: "page-stubs",
      setup(b) {
        b.onResolve({ filter: /(platform-guards|supabase\/server|next\/navigation|partners-next\/PartnersScreen|agent-gate|next-defaults|ai-agents\/runtime|ai-agents-source|^server-only)(\.ts)?$/ },
          (args) => ({ path: args.path.split("/").at(-1).replace(/\.ts$/u, ""), namespace: "stub" }));
        b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: PAGE_STUBS[args.path], loader: "js" }));
      },
    }],
  });
  return (await import(pathToFileURL(join(dir, "page.mjs")).href)).default;
};
const page = await bundlePage();
const actions = await bundle("src/lib/b2b-actions.ts", "actions.mjs");
const source = await bundle("src/lib/v3/b2b-source.ts", "source.mjs");

const ORG = id(1);
const ADMIN = { organizationId: ORG, systemRole: "admin", presentationRole: null, viewOnly: false, permissionKeys: [] };
const SALES = { ...ADMIN, systemRole: "staff", permissionKeys: ["lead.read", "lead.sales.workflow.manage"] };
const PREVIEW = { ...ADMIN, presentationRole: "sales" };
const VIEW_AS = { ...ADMIN, viewOnly: true };
// Руководитель отдела продаж (роль Sales Manager): право есть и у продавцов, роль знает только база.
const SALES_MANAGER = { ...SALES, permissionKeys: [...SALES.permissionKeys, "sales.register.manage"] };
const MANAGER_VIEW_AS = { ...SALES_MANAGER, viewOnly: true };
const [PARTNER, MESSAGE, CHAT, INBOUND, REQUEST, OTHER_CHAT, OTHER_INBOUND] = [id(2), id(3), id(4), id(5), id(6), id(7), id(8)];

function world({ actor = ADMIN, rpc = () => ({ data: null, error: null }), delivery = { status: "sent" } } = {}) {
  const calls = [];
  const sent = [];
  globalThis.__b2b = {
    agentReads: [],
    actor: () => actor,
    client: () => ({ schema: () => ({ rpc: async (fn, args) => { calls.push({ fn, args }); return rpc(fn, args); } }) }),
    send: (input) => { sent.push(input); return delivery; },
  };
  return { calls, sent };
}

const command = (operation = "note.add", payload = { partnerId: PARTNER, body: "Позвонить" }) => ({ operation, payload, requestId: REQUEST });
const send = (conversationId = CHAT) =>
  actions.sendB2bChatMessageAction({ partnerId: PARTNER, messageId: MESSAGE, conversationId, requestId: REQUEST });

const access = (answer) => (fn) => (fn === "b2b_access_v1" ? answer : { data: { status: "saved", partnerId: PARTNER }, error: null });

test("the head of sales writes when the database says so; a seller with the same permission is refused by it", async () => {
  let run = world({ actor: SALES_MANAGER, rpc: access({ data: true, error: null }) });
  assert.equal((await actions.runB2bCommandAction(command())).ok, true);
  assert.deepEqual(run.calls.map((call) => call.fn), ["b2b_access_v1", "b2b_command_v1"]);
  assert.deepEqual(run.calls[0].args, { p_organization_id: ORG });
  for (const answer of [{ data: false, error: null }, { data: null, error: { code: "XX000" } }, { data: "true", error: null }]) {
    run = world({ actor: SALES_MANAGER, rpc: access(answer) });
    assert.deepEqual(await actions.runB2bCommandAction(command()), { ok: false, code: "forbidden" });
    assert.deepEqual(run.calls.map((call) => call.fn), ["b2b_access_v1"], "nothing else is asked");
  }
});

test("partners for the funnel: read only when allowed; a failed read is not a refusal", async () => {
  const funnel = { data: { partners: [funnelRow(1)] }, error: null };
  const reply = (answer, read = funnel) => (fn) => (fn === "b2b_access_v1" ? answer : read);
  let run = world({ actor: SALES_MANAGER, rpc: reply({ data: true, error: null }) });
  let result = await source.readB2bFunnel(SALES_MANAGER);
  assert.deepEqual([result.status, result.value.map((partner) => partner.name)], ["ready", ["Партнёр 1"]]);
  assert.deepEqual(run.calls.map((call) => call.fn), ["b2b_access_v1", "b2b_funnel_v1"]);
  run = world({ actor: ADMIN, rpc: reply({ data: false, error: null }) });
  assert.equal((await source.readB2bFunnel({ ...ADMIN })).status, "ready", "the administrator needs no question");
  assert.deepEqual(run.calls.map((call) => call.fn), ["b2b_funnel_v1"]);
  for (const actor of [{ ...SALES }, { ...PREVIEW }, { ...SALES_MANAGER }]) {
    run = world({ actor, rpc: reply({ data: false, error: null }) });
    assert.equal(await source.readB2bFunnel(actor), null, "not for this person");
    assert.ok(run.calls.every((call) => call.fn === "b2b_access_v1"), "no names are read");
  }
  run = world({ actor: ADMIN, rpc: reply(null, { data: null, error: { code: "57014" } }) });
  result = await source.readB2bFunnel({ ...ADMIN });
  assert.equal(result.status, "unavailable");
});

test("when the access question itself fails, only the database's own answer shows partners", async () => {
  const failed = { data: null, error: { code: "57014" } };
  const world2 = (read) => world({ actor: SALES_MANAGER, rpc: (fn) => (fn === "b2b_access_v1" ? failed : read) });
  world2({ data: { partners: [funnelRow(1)] }, error: null });
  assert.equal((await source.readB2bFunnel({ ...SALES_MANAGER })).status, "ready", "the database let them read");
  for (const read of [{ data: null, error: { code: "42501" } }, failed]) {
    world2(read);
    assert.equal(await source.readB2bFunnel({ ...SALES_MANAGER }), null, "no note for someone it may not be for");
  }
  world2(null);
  assert.equal(await source.readB2bAccess({ ...SALES_MANAGER }), false, "no menu item on a guess");
});

test("only a real administrator or the head of sales, not previewing or viewing as someone, reaches the database", async () => {
  for (const actor of [SALES, PREVIEW, VIEW_AS, MANAGER_VIEW_AS]) {
    const { calls, sent } = world({ actor });
    assert.deepEqual(await actions.runB2bCommandAction(command()), { ok: false, code: "forbidden" });
    assert.deepEqual(await send(), { ok: false, code: "forbidden" });
    assert.deepEqual([calls, sent], [[], []]);
  }
});

test("a command goes to the administrator's own organisation; broken input never reaches the database", async () => {
  const { calls } = world({ rpc: () => ({ data: { status: "saved", partnerId: PARTNER }, error: null }) });
  for (const input of [null, { ...command(), extra: 1 }, command("partner.delete"), { ...command(), requestId: "1" }, command("note.add", "text"),
    command("note.add", { body: "x".repeat(40_000) })]) {
    assert.deepEqual(await actions.runB2bCommandAction(input), { ok: false, code: "invalid" });
  }
  assert.deepEqual(calls, []);
  const result = await actions.runB2bCommandAction(command());
  assert.equal(result.value.status, "saved");
  assert.deepEqual(calls, [{ fn: "b2b_command_v1", args: {
    p_organization_id: ORG, p_operation: "note.add", p_payload: { partnerId: PARTNER, body: "Позвонить" }, p_request_id: REQUEST,
  } }]);
});

test("database errors come back as stable codes, never as database text", async () => {
  for (const [code, expected] of [["42501", "forbidden"], ["22023", "invalid"], ["23505", "duplicate"], ["P0002", "missing"], ["XX000", "unavailable"]]) {
    world({ rpc: () => ({ data: null, error: { code, message: "secret detail" } }) });
    assert.deepEqual(await actions.runB2bCommandAction(command()), { ok: false, code: expected });
  }
});

function cardRpc({ status = "draft", linked = true, excluded = false, refusal = null, approve = "approved", mark = "sent" } = {}) {
  return (fn, args) => {
    if (fn === "b2b_partner_v1") {
      return { error: null, data: {
        partner: { id: PARTNER, name: "Агентство «Пример»", kind: "agency", stage: "replied" }, contacts: [], feed: [], log: [],
        pending: { id: MESSAGE, channel: "whatsapp", kind: "reply", status, body: "Здравствуйте!", author: "staff", refusal },
        chats: [{ conversationId: OTHER_CHAT, channel: "whatsapp", linked, excluded, lastInboundMessageId: OTHER_INBOUND },
          { conversationId: CHAT, channel: "whatsapp", linked, excluded, lastInboundMessageId: INBOUND }],
      } };
    }
    return { error: null, data: args.p_operation === "draft.approve" ? { status: approve, reason: approve === "refused" ? "daily_limit" : null } : { status: mark } };
  };
}

test("send: approve, then the ordinary manual reply in the chat the person saw, then mark it sent", async () => {
  const { calls, sent } = world({ rpc: cardRpc() });
  assert.deepEqual(await send(), { ok: true, status: "sent", recorded: true });
  assert.deepEqual(calls.map((call) => call.args.p_operation ?? call.fn), ["b2b_partner_v1", "draft.approve", "message.sent"]);
  assert.deepEqual(calls[0].args, { p_organization_id: ORG, p_partner_id: PARTNER, p_feed_limit: 30 });
  assert.deepEqual(calls[2].args.p_payload, { messageId: MESSAGE, via: "inbox" });
  assert.deepEqual(sent, [{ conversationId: CHAT, sourceMessageId: INBOUND, requestId: REQUEST, text: "Здравствуйте!" }]);
});

test("send: no chat, a refusal or an unconfirmed delivery never counts as sent", async () => {
  let run = world({ rpc: cardRpc({ linked: false }) });
  assert.deepEqual(await send(), { ok: false, code: "no_chat" });
  assert.deepEqual(run.calls.map((call) => call.fn), ["b2b_partner_v1"]);

  run = world({ rpc: cardRpc({ excluded: true }) });
  assert.deepEqual(await send(), { ok: false, code: "no_chat" }, "a chat that became a client's takes no partner reply");
  assert.deepEqual(run.sent, []);

  run = world({ rpc: cardRpc({ approve: "refused" }) });
  assert.deepEqual(await send(), { ok: false, code: "invalid", refusal: "daily_limit" });
  assert.deepEqual(run.sent, []);

  run = world({ rpc: cardRpc({ status: "approved", refusal: "do_not_contact" }) });
  assert.deepEqual(await send(), { ok: false, code: "invalid", refusal: "do_not_contact" });
  assert.deepEqual(run.sent, []);

  run = world({ rpc: cardRpc({ status: "approved" }), delivery: { status: "unknown" } });
  assert.deepEqual(await send(), { ok: true, status: "unknown", recorded: false });
  assert.deepEqual(run.calls.map((call) => call.args.p_operation ?? call.fn), ["b2b_partner_v1"], "nothing is marked until WhatsApp confirms");

  run = world({ rpc: cardRpc({ status: "approved", mark: "refused" }) });
  assert.deepEqual(await send(), { ok: true, status: "sent", recorded: false }, "a delivered reply that could not be marked says so");

  run = world({ rpc: cardRpc() });
  assert.deepEqual(await send(id(9)), { ok: false, code: "no_chat" }, "only a linked chat of this partner");
  assert.deepEqual(run.sent, []);
});

test("the Partners page by role: administrator and head of sales work, everyone else is turned away, the agent is the admin's", async () => {
  const board = { data: { newToday: 0, newLimit: 10, partners: [] }, error: null };
  const open = async (actor, answer = board, searchParams = {}) => {
    const run = world({ actor, rpc: () => answer });
    try {
      const element = await page({ searchParams: Promise.resolve(searchParams) });
      return { props: element.props, calls: run.calls.map((call) => call.fn), agentReads: globalThis.__b2b.agentReads.length };
    } catch (error) {
      if (!error.url) throw error;
      return { to: error.url, calls: run.calls.map((call) => call.fn), agentReads: globalThis.__b2b.agentReads.length };
    }
  };
  const admin = await open({ ...ADMIN }, board, { returnTo: "/pipeline?partner=" + PARTNER });
  assert.deepEqual([admin.props.readOnly, admin.props.agent, admin.props.funnelHref, admin.agentReads],
    [false, { ready: true, note: null }, "/pipeline?partner=" + PARTNER, 1]);
  const head = await open({ ...SALES_MANAGER });
  assert.deepEqual([head.props.readOnly, head.props.agent, head.agentReads], [false, null, 0], "no agent field, the agent is not even read");
  const viewed = await open({ ...VIEW_AS });
  assert.deepEqual([viewed.props.readOnly, viewed.props.agent, viewed.agentReads], [true, null, 0]);
  const seller = await open({ ...SALES_MANAGER }, { data: null, error: { code: "42501" } });
  assert.equal(seller.to, "/access-denied?from=%2Fpartners", "the database refuses a seller with the same permission");
  for (const actor of [{ ...SALES }, { ...PREVIEW }]) {
    const other = await open(actor);
    assert.deepEqual([other.to, other.calls], ["/access-denied?from=%2Fpartners", []], "nothing is read");
  }
});
