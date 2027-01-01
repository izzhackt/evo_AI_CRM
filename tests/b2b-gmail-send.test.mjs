// «Отправить» из ящика «Партнёров»: серверный путь на поддельном Gmail и выдуманной базе и вид карточки письма.
// node --experimental-strip-types --test tests/b2b-gmail-send.test.mjs
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { startFakeGmail } from "./helpers/fake-gmail.mjs";
import { loader } from "./helpers/load-ts.mjs";

const ORG = "11111111-1111-4111-8111-111111111111";
const MESSAGE = "22222222-2222-4222-8222-222222222222";
const ATTEMPT = "33333333-3333-4333-8333-333333333333";
const LETTER = { messageId: MESSAGE, to: "office@a.invalid", subject: "Партнёрство", body: "Здравствуйте!\nПредлагаем встретиться." };

const { sealGmailToken, gmailTokenContext } = loader({})("src/lib/integrations/gmail/token.ts");

/** Выдуманная база: токен, начало и конец отправки. `answers` подменяет ответ функции. */
function fakeDatabase(tokenKey, answers = {}) {
  const calls = [];
  const args = {};
  const rpc = async (name, given) => {
    calls.push(name);
    args[name] = given;
    if (name in answers) return typeof answers[name] === "function" ? answers[name](given) : answers[name];
    if (name === "b2b_gmail_may_send_v1") return { data: true, error: null };
    if (name === "b2b_gmail_token_v1") {
      return { data: { status: "ok", tokenCiphertext: sealGmailToken(tokenKey, "refresh-live", gmailTokenContext(ORG)) }, error: null };
    }
    if (name === "b2b_gmail_send_begin_v1") {
      return { data: { status: "ok", attempt: ATTEMPT, to: given.p_to, subject: given.p_seen_subject, body: given.p_seen_body,
        from: "evoadmissions@gmail.com", threadId: null, inReplyTo: null }, error: null };
    }
    if (name === "b2b_gmail_send_finish_v1") return { data: { status: given.p_outcome }, error: null };
    return { data: null, error: { code: "42883" } };
  };
  return { calls, args, client: { schema: () => ({ rpc }) } };
}

async function withMailbox(run, answers) {
  const fake = await startFakeGmail();
  fake.state.refresh.add("refresh-live");
  const saved = { ...process.env };
  Object.assign(process.env, {
    EVO_B2B_GMAIL_CLIENT_ID: "fake-client", EVO_B2B_GMAIL_CLIENT_SECRET: "fake-secret",
    EVO_B2B_GMAIL_TOKEN_KEY: randomBytes(32).toString("base64"), EVO_B2B_GMAIL_TEST_BASE_URL: fake.url,
  });
  const database = fakeDatabase(Buffer.from(process.env.EVO_B2B_GMAIL_TOKEN_KEY, "base64"), answers);
  const load = loader({
    "server-only": {},
    "../supabase/server.ts": { createSupabaseServerClient: async () => database.client },
    "./platform-supabase-service-client.ts": { createPlatformSupabaseServiceClient: () => database.client },
    "./platform-supabase-backend-config.ts": { getPlatformSupabaseBackendConfig: () => ({}) },
  });
  try {
    await run({ fake, database, send: (letter = LETTER) => load("src/lib/server/b2b-gmail-send.ts").sendB2bGmailLetter(ORG, letter) });
  } finally {
    process.env = saved;
    await fake.close();
  }
}
const finished = (database) => database.args.b2b_gmail_send_finish_v1;

test("the letter the database approved goes out once, with its attempt mark, and is recorded", async () => {
  await withMailbox(async ({ fake, database, send }) => {
    assert.deepEqual(await send(), { status: "sent", reason: undefined });
    assert.equal(fake.state.sent.length, 1);
    const { mail } = fake.state.sent[0];
    assert.match(mail, /^To: office@a\.invalid\r$/mu);
    assert.match(mail, new RegExp(`^X-EVO-Attempt: ${ATTEMPT}\\r$`, "mu"));
    assert.ok(mail.includes(Buffer.from("Здравствуйте!\r\nПредлагаем встретиться.").toString("base64").slice(0, 60)));
    assert.deepEqual([finished(database).p_outcome, finished(database).p_gmail_id, finished(database).p_attempt],
      ["sent", fake.state.sent[0].id, ATTEMPT]);
    assert.deepEqual(database.calls,
      ["b2b_gmail_may_send_v1", "b2b_gmail_token_v1", "b2b_gmail_send_begin_v1", "b2b_gmail_send_finish_v1"]);
    assert.equal(database.args.b2b_gmail_send_begin_v1.p_seen_body, LETTER.body, "the database compares what the person saw");
  });
});

test("a refusal of the database sends nothing", async () => {
  await withMailbox(async ({ fake, database, send }) => {
    assert.deepEqual(await send(), { status: "refused", reason: "changed" });
    assert.equal(fake.state.sent.length, 0);
    assert.equal(finished(database), undefined);
  }, { b2b_gmail_send_begin_v1: { data: { status: "refused", reason: "changed" }, error: null } });
});

test("a revoked access stops before the draft is touched", async () => {
  await withMailbox(async ({ fake, database, send }) => {
    fake.state.refresh.clear();
    assert.deepEqual(await send(), { status: "failed", reason: "reconnect" });
    assert.ok(!database.calls.includes("b2b_gmail_send_begin_v1"));
    assert.equal(fake.state.sent.length, 0);
  });
});

test("a refusal by Gmail is failed, no answer is unknown, and neither is retried", async () => {
  for (const [status, outcome, reason] of [[400, "failed", undefined], [429, "failed", "rate_limited"], [500, "unknown", undefined]]) {
    await withMailbox(async ({ fake, database, send }) => {
      fake.state.failSend = status;
      assert.deepEqual(await send(), { status: outcome, reason }, String(status));
      assert.equal(finished(database).p_outcome, outcome);
      assert.equal(fake.state.calls.filter((call) => call.startsWith("POST /gmail/v1/users/me/messages/send")).length, 1);
    });
  }
});

test("a thread that is gone does not block the letter", async () => {
  await withMailbox(async ({ fake, send }) => {
    fake.state.goneThreads.add("abc123");
    assert.equal((await send()).status, "sent");
    assert.equal(fake.state.sent.length, 1);
  }, { b2b_gmail_send_begin_v1: { data: { status: "ok", attempt: ATTEMPT, to: LETTER.to, subject: LETTER.subject,
    body: LETTER.body, from: "evoadmissions@gmail.com", threadId: "abc123", inReplyTo: "<x@a.invalid>" }, error: null } });
});

test("an unsaved result is reported as such and the outcome stays known", async () => {
  await withMailbox(async ({ send }) => {
    assert.deepEqual(await send(), { status: "sent", reason: undefined, recorded: false });
  }, { b2b_gmail_send_finish_v1: () => { throw new Error("connection lost"); } });
});

// --- Кто может нажать --------------------------------------------------------
test("in «view as» or read-only nothing is sent; who else may send is the database's answer", async () => {
  const sent = [];
  let actor;
  const { sendB2bGmailLetterAction } = loader({
    "next/headers": { headers: async () => new Map() },
    "next/navigation": { redirect: (to) => { throw new Error(to); } },
    "./platform-guards": { requirePlatformStaffActor: async () => actor },
    "./server/b2b-gmail": {},
    "./server/b2b-gmail-send": { sendB2bGmailLetter: async (organizationId, letter) => { sent.push([organizationId, letter]); return { status: "sent" }; } },
  })("src/lib/b2b-gmail-actions.ts");
  const admin = { organizationId: ORG, systemRole: "admin", presentationRole: null, viewOnly: false };
  for (const refused of [{ ...admin, viewOnly: true }, { ...admin, presentationRole: "sales" }]) {
    actor = refused;
    assert.deepEqual(await sendB2bGmailLetterAction(LETTER), { status: "forbidden" });
  }
  actor = admin;
  assert.deepEqual(await sendB2bGmailLetterAction({ ...LETTER, messageId: "not-an-id" }), { status: "unavailable" });
  assert.equal(sent.length, 0);
  assert.deepEqual(await sendB2bGmailLetterAction(LETTER), { status: "sent" });
  assert.deepEqual(sent, [[ORG, LETTER]]);
});

test("without the database's permission nothing goes to Google", async () => {
  await withMailbox(async ({ fake, database, send }) => {
    assert.deepEqual(await send(), { status: "forbidden" });
    assert.deepEqual(database.calls, ["b2b_gmail_may_send_v1"]);
    assert.deepEqual(fake.state.calls, [], "no token refresh and no send");
  }, { b2b_gmail_may_send_v1: { data: null, error: { code: "42501" } } });
});

// --- Карточка письма -----------------------------------------------------------
const card = loader({
  "server-only": {},
  "next/navigation": { useRouter: () => ({ push() {}, refresh() {} }), unstable_rethrow() {} },
  "@/lib/b2b-actions": { runB2bCommandAction: async () => ({}), sendB2bChatMessageAction: async () => ({}) },
  "@/lib/b2b-gmail-actions": { sendB2bGmailLetterAction: async () => ({}) },
});
const { PendingLetter } = card("src/components/staff/partners-next/PendingLetter.tsx");
const { b2bGmailRepeatsDoubt, b2bGmailSendMessage } = card("src/lib/v3/b2b-gmail.ts");

const pending = (over = {}) => ({ id: MESSAGE, channel: "email", kind: "offer", status: "draft", subject: "Партнёрство",
  body: "Здравствуйте!", author: "agent", refusal: null, ...over });
const contact = { id: "c1", channel: "email", value: "Office@a.invalid", personName: "Отдел приёма", roleTitle: null, sourceUrl: null };
const mailbox = (over = {}) => ({ connected: true, addresses: ["office@a.invalid"], defaultTo: "office@a.invalid",
  subject: "Re: Партнёрство", attempt: null, attemptTo: null, unconfirmed: [], ...over });
const show = (over = {}) => renderToStaticMarkup(createElement(PendingLetter, { partnerId: "p1", pending: pending(), chats: [],
  contacts: [contact], thread: "Партнёрство", gmail: mailbox(), readOnly: false, onEdit() {}, onDone() {}, onFail() {},
  more: { onNote() {} }, ...over }));
// Кнопки действий: у открывающей окно `data-slot` другой; «?» — всплывающая подсказка, не действие.
const buttons = (html) => [...html.matchAll(/<(?:button|a)([^>]*data-slot="[^"]+"[^>]*)>([\s\S]*?)<\/(?:button|a)>/gu)]
  .filter(([, attributes]) => !attributes.includes('data-slot="popover-trigger"'))
  .map(([, , inner]) => inner.replace(/<[^>]+>/gu, "")).filter(Boolean);
const disabled = (html, label) => new RegExp(`<button[^>]*disabled=""[^>]*>${label}<`, "u").test(html);

test("with the mailbox connected a draft is sent from the card, and who gets which subject is visible", () => {
  const html = show();
  assert.deepEqual(buttons(html).slice(0, 2), ["Одобрить и отправить", "Изменить"]);
  assert.match(html, /Отдел приёма[\s\S]*office@a\.invalid/u);
  assert.match(html, /Re: Партнёрство/u, "the subject that will really be sent");
  assert.ok(!html.includes("mailto:"));
  const two = show({ gmail: mailbox({ addresses: ["office@a.invalid", "dean@a.invalid"] }) });
  assert.match(two, /<select[^>]*aria-label="Кому"/u);
  assert.deepEqual(buttons(show({ pending: pending({ status: "approved" }) })).slice(0, 2), ["Отправить", "Отметить отправленным"]);
});

test("nothing is sent twice or without an address and a subject", () => {
  const unknown = show({ pending: pending({ status: "approved" }), gmail: mailbox({ attempt: "unknown" }) });
  assert.match(unknown, /Не знаем, ушло ли письмо/u);
  assert.ok(!buttons(unknown).includes("Отправить"));
  assert.equal(buttons(unknown)[0], "Отметить отправленным");
  const inFlight = show({ pending: pending({ status: "approved" }), gmail: mailbox({ attempt: "sending" }) });
  assert.ok(disabled(inFlight, "Отправляем…"));
  assert.ok(disabled(show({ gmail: mailbox({ subject: null }) }), "Одобрить и отправить"));
  assert.match(show({ gmail: mailbox({ subject: null }) }), /нет темы/u);
  assert.deepEqual(buttons(show({ gmail: mailbox({ addresses: [], defaultTo: null }), contacts: [] }))[0], "Добавить почту");
  assert.ok(disabled(show({ pending: pending({ refusal: "do_not_contact" }) }), "Одобрить и отправить"));
});

test("an unknown outcome is warned about even after the mailbox is disconnected, and nothing is opened again", () => {
  const html = show({ pending: pending({ status: "approved" }), gmail: mailbox({ connected: false, attempt: "unknown" }) });
  assert.match(html, /Не знаем, ушло ли письмо/u);
  assert.equal(buttons(html)[0], "Отметить отправленным");
  assert.ok(!html.includes("mailto:"), "no second copy by mistake");
});

test("while the outcome is unknown the card names the address that letter went to", () => {
  const html = show({ pending: pending({ status: "approved" }), gmail: mailbox({ addresses: ["office@a.invalid", "dean@a.invalid"],
    attempt: "unknown", attemptTo: "dean@a.invalid" }) });
  assert.match(html, /dean@a\.invalid/u);
  assert.ok(!/<select[^>]*aria-label="Кому"/u.test(html), "no choice of a new address");
  assert.ok(!html.includes("office@a.invalid"));
});

test("an address the agent added is confirmed by a person before anything goes to it", () => {
  const gmail = mailbox({ addresses: [], defaultTo: null, unconfirmed: ["office@a.invalid"] });
  const draft = show({ gmail });
  assert.match(draft, /office@a\.invalid[\s\S]*добавил агент, не подтверждён/u);
  assert.deepEqual(buttons(draft).slice(0, 2), ["Подтвердить адрес", "Изменить"]);
  assert.ok(!buttons(draft).includes("Одобрить и отправить"));
  // Письмо, уже отправленное из своей почты, всё равно можно отметить.
  assert.deepEqual(buttons(show({ gmail, pending: pending({ status: "approved" }) })).slice(0, 2),
    ["Подтвердить адрес", "Отметить отправленным"]);
});

test("an approved letter without a subject stays with the person's own mail", () => {
  const html = show({ pending: pending({ status: "approved", subject: null }), gmail: mailbox({ subject: null }) });
  assert.match(html, /нет темы: из ящика не отправить/u);
  assert.deepEqual(buttons(html).slice(0, 2), ["Открыть ещё раз", "Отметить отправленным"]);
});

test("without a connected mailbox the letter opens in the person's mail program as before", () => {
  for (const gmail of [null, mailbox({ connected: false })]) {
    const html = show({ gmail });
    assert.equal(buttons(html)[0], "Открыть в почте");
    assert.ok(!html.includes("Одобрить и отправить"));
  }
  assert.deepEqual(buttons(show({ readOnly: true })), []);
});

test("what is said after pressing is honest", () => {
  const say = (result) => b2bGmailSendMessage(result, { do_not_contact: "Партнёр просил не писать." });
  assert.equal(say({ status: "sent" }), null);
  assert.match(say({ status: "sent", recorded: false }), /ушло/u);
  assert.match(say({ status: "unknown" }), /Не знаем/u);
  assert.equal(say({ status: "refused", reason: "do_not_contact" }), "Партнёр просил не писать.");
  assert.match(say({ status: "refused", reason: "changed" }), /изменилось/u);
  assert.equal(say({ status: "refused", reason: "constructor" }), "Письмо отправить нельзя.");
  assert.match(say({ status: "failed", reason: "reconnect" }), /Администратор подключает ящик заново/u);
  // Карточка с неизвестным исходом предупреждает сама, поэтому те же слова под кнопками второй раз не пишутся.
  const doubted = mailbox({ attempt: "unknown" });
  assert.ok(b2bGmailRepeatsDoubt(say({ status: "unknown" }), doubted));
  assert.ok(b2bGmailRepeatsDoubt(say({ status: "refused", reason: "unknown_outcome" }), doubted));
  assert.ok(!b2bGmailRepeatsDoubt(say({ status: "unknown" }), mailbox()), "no warning on the card yet");
  assert.ok(!b2bGmailRepeatsDoubt("Не получилось сохранить.", doubted), "another failure stays visible");
});
