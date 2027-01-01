// «Gmail для B2B»: блок настроек, адрес возврата из Google и отключение — на поддельном Google и выдуманной базе.
// node --experimental-strip-types --test tests/b2b-gmail-screen.test.mjs
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

import { startFakeGmail } from "./helpers/fake-gmail.mjs";

const require = createRequire(import.meta.url);
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const ORG = "11111111-1111-4111-8111-111111111111";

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

// --- Блок в настройках ------------------------------------------------------
const screen = loader({ "server-only": {}, "@/lib/b2b-gmail-actions": { startB2bGmailSignInAction: async () => {}, disconnectB2bGmailAction: async () => {} } });
const { B2bGmailNext } = screen("src/components/staff/settings-next/B2bGmailNext.tsx");
const { B2B_GMAIL_MAILBOX, parseB2bGmailStatus } = screen("src/lib/v3/b2b-gmail.ts");

const status = (over = {}) => ({ state: "connected", errorCode: null, syncedAt: "2027-01-02T06:30:00.000Z", checkedAt: null, loading: false, addresses: 118, ...over });
const show = (view, notice) => renderToStaticMarkup(createElement(B2bGmailNext, { view: { configured: true, status: status(), readOnly: false, ...view }, notice }));
const buttons = (html) => [...html.matchAll(/<button[^>]*type="submit"[^>]*>(.*?)<\/button>/gu)].map(([, label]) => label);

test("the screen names the same mailbox as the adapter", () => {
  assert.equal(B2B_GMAIL_MAILBOX, screen("src/lib/integrations/gmail/config.ts").B2B_GMAIL_ADDRESS);
});

test("each state offers only what makes sense there", () => {
  assert.deepEqual(buttons(show({ status: status({ state: "none", syncedAt: null, addresses: 0 }) })), ["Подключить"]);
  assert.deepEqual(buttons(show({})), ["Переподключить", "Отключить"]);
  assert.deepEqual(buttons(show({ status: status({ state: "reconnect", errorCode: "token_revoked" }) })), ["Переподключить", "Отключить"]);
  assert.match(show({ status: status({ state: "reconnect", errorCode: "token_revoked" }) }), /Google отозвал доступ/u);
  // Без ключей на сервере, без прочитанного состояния и в «Смотреть как» кнопок нет.
  for (const view of [{ configured: false, status: null }, { status: null }, { readOnly: true }]) {
    assert.deepEqual(buttons(show(view)), [], JSON.stringify(view));
  }
  assert.match(show({ configured: false, status: null }), /ключи Google на сервере/u);
  // Неизвестный ключ из базы на экран не попадает.
  const odd = show({ status: status({ errorCode: "some_new_code" }) });
  assert.ok(!odd.includes("some_new_code") && odd.includes("Повторим сами"));
  assert.match(show({ status: status({ errorCode: "constructor" }) }), /Повторим сами/u);
});

test("the answer after signing in is shown, an unknown one is not", () => {
  assert.match(show({}, "wrong_account"), /Это другой ящик/u);
  for (const unknown of ["nonsense", "constructor", "__proto__"]) assert.doesNotMatch(show({}, unknown), /role="status"/u, unknown);
});

test("the status reader keeps only known states", () => {
  assert.equal(parseB2bGmailStatus({ state: "broken", addresses: 1 }), null);
  assert.equal(parseB2bGmailStatus(null), null);
  assert.deepEqual(parseB2bGmailStatus({ ...status(), secretExtra: "x" }), status());
});

// --- Вход, возврат из Google и отключение -----------------------------------
const admin = { organizationId: ORG, systemRole: "admin", presentationRole: null, viewOnly: false };

/** Выдуманная база: только функции, которые зовёт сервер входа. */
function fakeDatabase() {
  const db = { states: new Map(), account: null, calls: [] };
  const rpc = async (name, args) => {
    db.calls.push(name);
    if (name === "b2b_gmail_oauth_start_v1") {
      db.states.set(args.p_state_sha256, args.p_code_verifier);
      return { data: { status: "ok" }, error: null };
    }
    if (name === "b2b_gmail_oauth_take_v1") {
      const codeVerifier = db.states.get(args.p_state_sha256);
      db.states.delete(args.p_state_sha256);
      return { data: codeVerifier ? { status: "ok", codeVerifier, membershipId: "m-1" } : { status: "expired" }, error: null };
    }
    if (name === "b2b_gmail_connect_v1") {
      db.account = args.p_token_ciphertext;
      return { data: { status: "connected" }, error: null };
    }
    if (name === "b2b_gmail_token_v1") {
      return { data: db.account ? { status: "ok", tokenCiphertext: db.account } : { status: "not_connected" }, error: null };
    }
    if (name === "b2b_gmail_disconnect_v1") {
      const had = db.account !== null;
      db.account = null;
      return { data: { status: had ? "disconnected" : "not_connected" }, error: null };
    }
    return { data: null, error: { code: "42883" } };
  };
  return { ...db, db, client: { schema: () => ({ rpc }) } };
}

async function withServer(run, options) {
  const fake = await startFakeGmail(options);
  const saved = { ...process.env };
  Object.assign(process.env, {
    EVO_B2B_GMAIL_CLIENT_ID: "fake-client", EVO_B2B_GMAIL_CLIENT_SECRET: "fake-secret",
    EVO_B2B_GMAIL_TOKEN_KEY: randomBytes(32).toString("base64"), EVO_B2B_GMAIL_TEST_BASE_URL: fake.url,
  });
  const database = fakeDatabase();
  const session = { current: { status: "active", actor: admin } };
  const load = loader({
    "server-only": {},
    "../supabase/server.ts": { createSupabaseServerClient: async () => database.client },
    "./platform-supabase-service-client.ts": { createPlatformSupabaseServiceClient: () => database.client },
    "./platform-supabase-backend-config.ts": { getPlatformSupabaseBackendConfig: () => ({}) },
    "../../../../../lib/platform-auth.ts": { resolvePlatformActor: async () => session.current },
  });
  const server = load("src/lib/server/b2b-gmail.ts");
  const { GET } = load("src/app/api/v3/b2b-gmail/callback/route.ts");
  const host = "127.0.0.1:3000";
  // Как браузер: адрес Google → согласие → возврат на наш адрес.
  const signIn = async () => {
    const started = await server.startB2bGmailSignIn(ORG, host);
    const consent = await fetch(started.url, { redirect: "manual" });
    return { started: new URL(started.url), back: consent.headers.get("location") };
  };
  const callback = async (url) => {
    const response = await GET(new Request(url, { headers: { host } }));
    return new URL(response.headers.get("location"));
  };
  try {
    await run({ fake, db: database.db, session, server, signIn, callback, host });
  } finally {
    process.env = saved;
    await fake.close();
  }
}

test("connecting saves only a sealed token, once per state", async () => {
  await withServer(async ({ fake, db, signIn, callback, host }) => {
    const { started, back } = await signIn();
    assert.equal(started.searchParams.get("access_type"), "offline");
    assert.equal(started.searchParams.get("code_challenge_method"), "S256");
    assert.equal(started.searchParams.get("redirect_uri"), `http://${host}/api/v3/b2b-gmail/callback`);
    const done = await callback(back);
    assert.equal(done.search, "?section=integrations&gmail=connected");
    const [token] = fake.state.refresh;
    assert.ok(db.account && !db.account.includes(token), "the database holds no readable token");
    assert.equal((await callback(back)).searchParams.get("gmail"), "expired", "a state works once");
  });
});

test("another account, a refusal and a stranger save nothing", async () => {
  await withServer(async ({ fake, db, signIn, callback }) => {
    const other = await signIn();
    assert.equal((await callback(other.back)).searchParams.get("gmail"), "wrong_account");
    assert.equal(fake.state.refresh.size, 0, "the granted access is revoked");
    assert.equal(db.account, null);
  }, { address: "someone.else@gmail.com" });
  await withServer(async ({ db, session, signIn, callback, host }) => {
    const { started } = await signIn();
    const state = started.searchParams.get("state");
    const denied = await callback(`http://${host}/api/v3/b2b-gmail/callback?error=access_denied&state=${state}`);
    assert.equal(denied.searchParams.get("gmail"), "denied");
    const again = await signIn();
    for (const [current, path] of [
      [{ status: "anonymous" }, "/login"],
      [{ status: "active", actor: { ...admin, systemRole: "staff" } }, "/access-denied"],
      [{ status: "active", actor: { ...admin, viewOnly: true } }, "/access-denied"],
      [{ status: "active", actor: { ...admin, presentationRole: "sales" } }, "/access-denied"],
    ]) {
      session.current = current;
      assert.equal((await callback(again.back)).pathname, path, JSON.stringify(current));
    }
    assert.equal(db.account, null);
    assert.ok(!db.calls.includes("b2b_gmail_connect_v1"));
  });
});

test("disconnect revokes at Google and deletes the token, and says when Google did not confirm", async () => {
  await withServer(async ({ fake, db, server, signIn, callback }) => {
    await callback((await signIn()).back);
    assert.equal(await server.disconnectB2bGmail(ORG), "disconnected");
    assert.equal(fake.state.refresh.size, 0);
    assert.equal(db.account, null);
    await callback((await signIn()).back);
    process.env.EVO_B2B_GMAIL_TOKEN_KEY = randomBytes(32).toString("base64");
    assert.equal(await server.disconnectB2bGmail(ORG), "not_revoked", "an unreadable token is deleted anyway");
    assert.equal(db.account, null);
  });
});

test("the timer pass does nothing until the server is set up and says so when half set up", async () => {
  const { runB2bGmailSyncPass } = loader({
    "server-only": {},
    "./platform-supabase-service-client.ts": { createPlatformSupabaseServiceClient: () => assert.fail("no database yet") },
    "./platform-supabase-backend-config.ts": { getPlatformSupabaseBackendConfig: () => ({}) },
  })("src/lib/server/b2b-gmail-sync.ts");
  const pass = (environment) => runB2bGmailSyncPass({ environment, createStore: () => assert.fail("no store yet"), fetch: () => assert.fail("no Google") });
  assert.deepEqual(await pass({}), { exitCode: 0, log: { event: "b2b_gmail_sync", status: "idle", reason: "not_configured" } });
  assert.equal((await pass({ EVO_B2B_GMAIL_CLIENT_ID: "x" })).log.reason, "bad_settings");
});
