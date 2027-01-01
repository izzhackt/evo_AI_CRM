// Проход синхронизации ящика на поддельном Google и выдуманных письмах. Базу заменяет хранилище в памяти: правила
// отбора писем в самой базе проверяет supabase/tests/platform_b2b_gmail.sql.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";

import { readGmailConfig } from "../src/lib/integrations/gmail/config.ts";
import { completeGmailSignIn } from "../src/lib/integrations/gmail/connect.ts";
import { createGmailSignIn, gmailAuthorizationUrl } from "../src/lib/integrations/gmail/oauth.ts";
import { syncGmailMailbox } from "../src/lib/integrations/gmail/sync.ts";
import { gmailTokenContext, sealGmailToken } from "../src/lib/integrations/gmail/token.ts";
import { fakeMessage, startFakeGmail } from "./helpers/fake-gmail.mjs";

const ORG = "11111111-1111-4111-8111-111111111111";
const ME = "evoadmissions@gmail.com";

function memoryStore(config, addresses) {
  const state = {
    connection: "connected", historyId: null, synced: [], pending: null, addresses, letters: new Map(), finishes: [],
    sealed: sealGmailToken(config.tokenKey, "refresh-test", gmailTokenContext(ORG)),
  };
  const store = {
    claim: async () => state.connection === "reconnect" ? { status: "reconnect" } : {
      status: "claimed", lease: "lease", tokenCiphertext: state.sealed, historyId: state.historyId,
      syncedAddresses: state.synced, pendingLoad: state.pending, addresses: state.addresses,
    },
    store: async (_lease, letters) => {
      const counts = { stored: 0, linked: 0, skipped: 0, refused: 0 };
      for (const letter of letters) {
        counts[state.letters.has(letter.gmailId) ? "skipped" : "stored"] += 1;
        state.letters.set(letter.gmailId, letter);
      }
      return counts;
    },
    finish: async (_lease, result) => {
      state.finishes.push(result);
      if ("historyId" in result) state.historyId = result.historyId;
      if ("syncedAddresses" in result) state.synced = result.syncedAddresses;
      if ("pendingLoad" in result) state.pending = result.pendingLoad;
      if (result.reconnect) state.connection = "reconnect";
    },
  };
  return { state, store };
}

const mail = (id, from, to, more = {}) => fakeMessage({
  id, at: "2026-03-01T10:00:00Z", headers: { From: from, To: to, Subject: `Letter ${id}` }, text: `body of ${id}`, ...more,
});

async function withMailbox(addresses, run) {
  const fake = await startFakeGmail();
  fake.state.refresh.add("refresh-test");
  const config = readGmailConfig({
    EVO_B2B_GMAIL_CLIENT_ID: "fake-client", EVO_B2B_GMAIL_CLIENT_SECRET: "fake-secret",
    EVO_B2B_GMAIL_TOKEN_KEY: randomBytes(32).toString("base64"), EVO_B2B_GMAIL_TEST_BASE_URL: fake.url,
  });
  const memory = memoryStore(config, addresses);
  const pass = (limit, fetchImpl) => syncGmailMailbox({
    config, organizationId: ORG, store: memory.store, limit, fetch: fetchImpl,
  });
  try {
    await run({ fake, pass, ...memory });
  } finally {
    await fake.close();
  }
}

const ids = (state) => [...state.letters.keys()].sort();
const full = (fake, id) => fake.state.calls.includes(`GET /gmail/v1/users/me/messages/${id}?full`);

test("only partner mail leaves Gmail: private letters, drafts, spam and spoofed names are never stored", async () => {
  await withMailbox(["office@a.invalid"], async ({ fake, pass, state }) => {
    fake.add(mail("a1", "office@a.invalid", ME));
    fake.add(mail("a2", ME, "Office <office@a.invalid>"));
    fake.add(mail("a3", "bank@money.invalid", ME));
    fake.add(mail("a4", "\"office@a.invalid\" <stranger@x.invalid>", ME));
    fake.add(mail("a5", "office@a.invalid", ME, { labelIds: ["SPAM"] }));
    fake.add(mail("a6", ME, "office@a.invalid", { labelIds: ["DRAFT"] }));
    const first = await pass();
    assert.equal(first.status, "done");
    assert.deepEqual(ids(state), ["a1", "a2"]);
    assert.equal(full(fake, "a4"), false, "a spoofed display name is seen only by its headers");
    assert.equal(state.historyId, String(fake.state.historyId));

    // Дальше по истории: чужое письмо смотрим только по заголовкам, тело не скачиваем.
    fake.add(mail("b1", "mum@family.invalid", ME));
    fake.add(mail("b2", "office@a.invalid", ME));
    const second = await pass();
    assert.deepEqual(ids(state), ["a1", "a2", "b2"]);
    assert.equal(second.stored, 1);
    assert.equal(full(fake, "b1"), false);
    assert.equal(fake.state.calls.includes("GET /gmail/v1/users/me/messages/b1?metadata"), true);
    assert.deepEqual(await pass(), { status: "done", reason: null, checked: 0, stored: 0, linked: 0, skipped: 0, refused: 0 });
  });
});

test("expired history loads everything again without doubling", async () => {
  await withMailbox(["office@a.invalid"], async ({ fake, pass, state }) => {
    fake.add(mail("c1", "office@a.invalid", ME));
    await pass();
    fake.add(mail("c2", "office@a.invalid", ME));
    // Старая позиция забыта, свежая (из профиля) читается.
    fake.state.oldestHistory = fake.state.historyId;
    const again = await pass();
    assert.equal(again.status, "done");
    assert.deepEqual([again.stored, again.skipped], [1, 1]);
    assert.deepEqual(ids(state), ["c1", "c2"]);
    assert.equal(state.historyId, String(fake.state.historyId));
  });
});

test("a long first load and a long history tail are split over passes and nothing is lost", async () => {
  await withMailbox(["office@a.invalid"], async ({ fake, pass, state }) => {
    for (let n = 0; n < 5; n += 1) fake.add(mail(`d${n}`, "office@a.invalid", ME));
    fake.state.pageSize = 2;
    const first = await pass(2);
    assert.equal(first.status, "partial");
    assert.equal(state.historyId, null, "the position is kept until the load is complete");
    while ((await pass(2)).status === "partial");
    assert.equal(state.letters.size, 5);
    assert.equal(state.pending, null);
    for (let n = 0; n < 5; n += 1) fake.add(mail(`e${n}`, "office@a.invalid", ME));
    const tail = await pass(2);
    assert.equal(tail.status, "partial");
    assert.deepEqual(state.pending, { history: true });
    while ((await pass(2)).status === "partial");
    assert.equal(state.letters.size, 10);
  });
});

test("mail that arrives while a full load is running is read before the pass counts the mailbox as up to date", async () => {
  await withMailbox(["office@a.invalid"], async ({ fake, pass, state }) => {
    fake.add(mail("i1", "office@a.invalid", ME));
    // Письмо появляется сразу после поиска: его нет в загрузке, оно есть только в истории.
    let arrived = false;
    const during = async (url, init) => {
      const answer = await fetch(url, init);
      if (!arrived && new URL(url).searchParams.has("q")) { arrived = true; fake.add(mail("i2", ME, "office@a.invalid")); }
      return answer;
    };
    assert.equal((await pass(undefined, during)).status, "done");
    assert.deepEqual(ids(state), ["i1", "i2"]);
    assert.equal(state.historyId, String(fake.state.historyId));
  });
});

test("a load that used up the pass leaves the history for the next one and the mailbox not up to date", async () => {
  await withMailbox(["office@a.invalid"], async ({ fake, pass, state }) => {
    fake.add(mail("j1", "office@a.invalid", ME));
    assert.equal((await pass(1)).status, "partial");
    // Пока это так, база не считает неясную отправку несостоявшейся.
    assert.deepEqual(state.pending, { history: true });
    fake.add(mail("j2", ME, "office@a.invalid"));
    assert.equal((await pass()).status, "done");
    assert.deepEqual(ids(state), ["j1", "j2"]);
  });
});

test("a newly allowed partner address is loaded with its old mail", async () => {
  await withMailbox(["office@a.invalid"], async ({ fake, pass, state }) => {
    fake.add(mail("f1", "office@a.invalid", ME));
    fake.add(mail("f2", "hello@b.invalid", ME));
    await pass();
    assert.deepEqual(ids(state), ["f1"]);
    state.addresses = ["office@a.invalid", "hello@b.invalid"];
    await pass();
    assert.deepEqual(ids(state), ["f1", "f2"]);
    assert.deepEqual([...state.synced].sort(), ["hello@b.invalid", "office@a.invalid"]);
    // Убранный адрес не считается загруженным: вернут — догрузим снова.
    state.addresses = ["office@a.invalid"];
    await pass();
    assert.deepEqual(state.synced, ["office@a.invalid"]);
  });
});

test("without partner addresses nothing is searched", async () => {
  await withMailbox([], async ({ fake, pass, state }) => {
    fake.add(mail("g1", "bank@money.invalid", ME));
    assert.equal((await pass()).reason, "no_addresses");
    assert.equal(state.letters.size, 0);
    assert.equal(fake.state.calls.some((call) => call.includes("/messages")), false);
  });
});

test("a revoked access or a changed server key stops sync until an admin reconnects", async () => {
  await withMailbox(["office@a.invalid"], async ({ fake, pass, state }) => {
    fake.add(mail("h1", "office@a.invalid", ME));
    fake.state.refresh.clear();
    const report = await pass();
    assert.deepEqual([report.status, report.reason], ["failed", "token_revoked"]);
    assert.equal(state.finishes.at(-1).reconnect, true);
    assert.equal(state.letters.size, 0);
    assert.equal((await pass()).reason, "reconnect");
    state.connection = "connected";
    state.sealed = "not a sealed value";
    assert.equal((await pass()).reason, "token_unreadable");
  });
});

test("only the shared mailbox with both permissions connects, and only another account's access is revoked", async () => {
  const config = (fake) => readGmailConfig({
    EVO_B2B_GMAIL_CLIENT_ID: "fake-client", EVO_B2B_GMAIL_CLIENT_SECRET: "fake-secret",
    EVO_B2B_GMAIL_TOKEN_KEY: randomBytes(32).toString("base64"), EVO_B2B_GMAIL_TEST_BASE_URL: fake.url,
  });
  const attempt = async (options, scope) => {
    const fake = await startFakeGmail(options);
    try {
      const pkce = createGmailSignIn();
      const redirectUri = "http://127.0.0.1:3000/api/v3/b2b-gmail/callback";
      const answer = await fetch(gmailAuthorizationUrl(config(fake), { redirectUri, state: pkce.state, challenge: pkce.challenge }), { redirect: "manual" });
      const code = new URL(answer.headers.get("location")).searchParams.get("code");
      if (scope) fake.state.grantedScope = scope;
      const outcome = await completeGmailSignIn(config(fake), { code, verifier: pkce.verifier, redirectUri });
      return { outcome, left: fake.state.refresh.size, calls: fake.state.calls };
    } finally {
      await fake.close();
    }
  };
  const ok = await attempt({});
  assert.equal(ok.outcome.status, "ok");
  assert.ok(ok.outcome.refreshToken);
  const other = await attempt({ address: "someone.else@gmail.com" });
  assert.deepEqual([other.outcome.status, other.left], ["wrong_account", 0]);
  const half = await attempt({}, "https://www.googleapis.com/auth/gmail.readonly");
  // Отзыв доступа общего ящика убил бы и действующее подключение, поэтому здесь Google не отзываем (токен не храним).
  assert.deepEqual([half.outcome.status, half.left], ["missing_scope", 1]);
  assert.equal(half.calls.some((call) => call.includes("/messages")), false, "no mail is read, only whose account it is");
  // Чужой ящик с одной галочкой не остаётся с доступом.
  const halfOther = await attempt({ address: "someone.else@gmail.com" }, "https://www.googleapis.com/auth/gmail.compose");
  assert.deepEqual([halfOther.outcome.status, halfOther.left], ["wrong_account", 0]);
});
