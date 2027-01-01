import assert from "node:assert/strict";
import * as asyncHooks from "node:async_hooks";
import { readFileSync } from "node:fs";
import test from "node:test";

import ts from "typescript";

import * as platformAccess from "../src/lib/platform-access.ts";
import * as caseTaskContract from "../src/lib/platform-admissions-task-contract.ts";
import * as staffTaskContract from "../src/lib/platform-staff-task-contract.ts";
import * as viewAs from "../src/lib/view-as.ts";

const {
  VIEW_AS_HEADER, VIEW_AS_REFUSED_COOKIE, parseViewAsState, quietViewAs, reportViewAsRefusal, requestViewAsFetch,
  setViewAsNotice, setViewAsReader, viewAsAllows, viewAsFetch, viewAsOpensAsSelf, viewAsPageFetch, viewAsTarget,
} = viewAs;
const TARGET = "a4860000-0000-4000-8000-000000000302";
const API = "https://db.example.test";

function recorder() {
  const sent = [];
  return { sent, send: async (input, init) => { sent.push({ url: String(input), init }); return new Response("ok"); } };
}

test("while viewing, reads and database calls go through and name the viewed person", async () => {
  const { sent, send } = recorder();
  const viewing = viewAsFetch(TARGET, send);
  await viewing(`${API}/rest/v1/rpc/staff_access_snapshot`, { method: "POST", headers: { apikey: "k" } });
  await viewing(`${API}/storage/v1/object/documents/passport.pdf`);
  assert.equal(sent.length, 2);
  for (const { init } of sent) assert.equal(init.headers.get(VIEW_AS_HEADER), TARGET);
  assert.equal(sent[0].init.headers.get("apikey"), "k");
});

test("while viewing, files and accounts cannot be changed", async () => {
  const { sent, send } = recorder();
  const viewing = viewAsFetch(TARGET, send);
  for (const [method, path] of [
    ["POST", "/storage/v1/object/documents/a.pdf"], ["DELETE", "/storage/v1/object/documents"],
    ["PUT", "/storage/v1/object/documents/a.pdf"], ["POST", "/storage/v1/object/upload/sign/documents/a.pdf"],
    ["POST", "/storage/v1/object/copy"], ["POST", "/auth/v1/admin/users"], ["PUT", "/auth/v1/admin/users/1"],
    ["DELETE", "/auth/v1/admin/users/1"], ["PUT", "/auth/v1/user"],
  ]) {
    const response = await viewing(`${API}${path}`, { method });
    assert.equal(response.status, 403, `${method} ${path}`);
    assert.equal((await response.json()).message, "view_as_read_only");
  }
  assert.equal(sent.length, 0);
});

test("own sign-in keeps refreshing and signing out, file links still open", () => {
  for (const path of ["/auth/v1/token?grant_type=refresh_token", "/auth/v1/logout?scope=local",
    "/storage/v1/object/sign/documents/a.pdf", "/storage/v1/object/list/documents"]) {
    assert.equal(viewAsAllows(`${API}${path}`, "POST"), true, path);
  }
});

test("the privileged client follows the request: plain without a viewer, locked with one", async () => {
  const original = globalThis.fetch;
  const { sent, send } = recorder();
  globalThis.fetch = send;
  try {
    setViewAsReader(async () => null);
    assert.equal((await requestViewAsFetch(`${API}/auth/v1/admin/users`, { method: "POST" })).status, 200);
    assert.equal(sent[0].init.headers, undefined);
    setViewAsReader(async () => TARGET);
    assert.equal((await requestViewAsFetch(`${API}/auth/v1/admin/users`, { method: "POST" })).status, 403);
    assert.equal(sent.length, 1);
  } finally {
    globalThis.fetch = original;
    delete globalThis.evoViewAsReader;
  }
});

test("downloads open as the admin themselves; screen data stays the viewed person's", () => {
  for (const path of ["/api/v3/communication-media/x", "/api/v2/document-versions/x/download", "/api/v2/document-versions/zip",
    "/api/v3/team-chat-attachments/x", "/api/v3/company-file-versions/x/download", "/api/v3/telephony/recordings/x"]) {
    assert.equal(viewAsOpensAsSelf(path), true, path);
  }
  for (const path of ["/api/v3/inbox/pulse", "/api/v3/inbox/conversations/x/messages", "/api/v3/notifications/state", "/api/v3/inbox/presence",
    // Файл своей версии «Быстрых ответов» открыт только её хозяину: администратор видит его, пока смотрит его глазами.
    "/api/v3/quick-replies/files/x"]) {
    assert.equal(viewAsOpensAsSelf(path), false, path);
  }
});

test("the database answer is read tolerantly and junk is nobody", () => {
  assert.equal(parseViewAsState(null), null);
  assert.equal(viewAsTarget("not-a-person"), null);
  assert.equal(viewAsTarget(TARGET), TARGET);
  assert.deepEqual(parseViewAsState({ people: [{ id: TARGET, name: "Тестовый Сотрудник", extra: 1 }, { id: "x" }], viewing: null }),
    { people: [{ id: TARGET, name: "Тестовый Сотрудник" }], viewing: null });
  assert.deepEqual(parseViewAsState({ people: [], viewing: { authUserId: TARGET, email: "a@example.test" } }).viewing,
    { authUserId: TARGET, email: "a@example.test" });
});

// QA №25: под чужими глазами база отклоняет запись (транзакция только для чтения). Команды говорят это сразу, а не «не удалось».
const actionModule = (path, stubs) => {
  const code = ts.transpileModule(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const compiled = { exports: {} };
  new Function("require", "module", "exports", code)((id) => {
    assert.ok(Object.hasOwn(stubs, id), `unexpected dependency ${id}`);
    return stubs[id];
  }, compiled, compiled.exports);
  return compiled.exports;
};

test("saving a task while viewing answers «только просмотр» and never reaches the database", async () => {
  const noDatabase = { createSupabaseServerClient: async () => { throw new Error("database must not be reached"); } };
  const common = {
    "./platform-access.ts": platformAccess,
    "next/cache": { revalidatePath() {} },
    "./platform-guards": { requirePlatformStaffActor: async () => ({ viewOnly: true, systemRole: "staff", presentationRole: null, permissionKeys: [] }) },
    "./supabase/server": noDatabase,
  };
  const staffActions = actionModule("src/lib/platform-staff-task-actions.ts", {
    ...common, "./platform-staff-task-contract": staffTaskContract, "./server/action-form-fields": {},
  });
  const caseActions = actionModule("src/lib/platform-admissions-task-actions.ts", {
    ...common, "node:crypto": { randomUUID: () => TARGET }, "./platform-admissions-task-contract.ts": caseTaskContract, "./server/action-form-fields": {},
  });
  const form = new FormData();
  form.set("request_id", TARGET);
  assert.equal((await staffActions.mutateStaffTaskAction({ status: "idle", requestId: TARGET, taskId: null, version: null }, form)).status, "view_only");
  const idle = { status: "idle", requestId: TARGET, caseTaskId: null, version: null, changedAt: null };
  assert.equal((await caseActions.createPlatformAdmissionsTaskAction(idle, form)).status, "view_only");
  assert.equal((await caseActions.changePlatformAdmissionsTaskAction(idle, form)).status, "view_only");
});

test("saving a card note while viewing answers «только просмотр», not «временно недоступны»", async () => {
  const notes = actionModule("src/lib/platform-case-note-actions.ts", {
    "./platform-access.ts": platformAccess,
    "node:crypto": { randomUUID: () => TARGET },
    "next/cache": { revalidatePath() {} },
    "./platform-guards": { requirePlatformStaffActor: async () => ({ viewOnly: true, systemRole: "staff", presentationRole: null, permissionKeys: [] }) },
    "./platform-case-notes": { createCaseNote: async () => { throw new Error("database must not be reached"); } },
    "./server/action-form-fields": {},
  });
  const form = new FormData();
  form.set("request_id", TARGET);
  assert.equal((await notes.createCaseNoteAction({ status: "idle", requestId: TARGET, caseNoteId: null, createdAt: null }, form)).status, "view_only");
});

// QA №25: одно место на все остальные действия. Сервер отмечает отказ, страница вместо «не удалось» говорит «только просмотр».
const noticed = () => {
  const seen = [];
  setViewAsNotice({ report: async () => { seen.push("refused"); }, quiet: (work) => work() });
  return seen;
};

test("while viewing, a refused write is reported; an ordinary database answer is not", async () => {
  const seen = noticed();
  const answer = (status, body) => viewAsFetch(TARGET, async () => Response.json(body, { status }));
  try {
    const refused = await answer(405, { code: "25006", message: "cannot execute INSERT in a read-only transaction" })(`${API}/rest/v1/rpc/x`, { method: "POST" });
    assert.equal(seen.length, 1);
    assert.equal((await refused.json()).code, "25006", "the caller still reads the answer");
    await answer(403, { code: "42501" })(`${API}/rest/v1/rpc/x`, { method: "POST" });
    await answer(200, { code: "25006" })(`${API}/rest/v1/notes?select=code`);
    assert.equal(seen.length, 1);
    await answer(200, {})(`${API}/storage/v1/object/documents/a.pdf`, { method: "PUT" });
    assert.equal(seen.length, 2, "a write stopped before the database counts too");
  } finally {
    delete globalThis.evoViewAsNotice;
  }
});

test("the server marks the refusal with a short cookie, and stays silent for writes the page makes by itself", async () => {
  const written = [];
  actionModule("src/lib/supabase/server.ts", {
    "node:async_hooks": asyncHooks,
    "@supabase/ssr": {},
    "next/headers": { cookies: async () => ({ get: () => undefined, set: (name, value) => written.push([name, value]) }) },
    "./config.ts": {}, "./stateless-client.ts": {}, "../session-cookie.ts": {},
    "../view-as.ts": viewAs,
  });
  try {
    await quietViewAs(async () => { await Promise.resolve(); await reportViewAsRefusal(); });
    assert.deepEqual(written, []);
    await reportViewAsRefusal();
    assert.deepEqual(written, [[VIEW_AS_REFUSED_COOKIE, "1"]]);
  } finally {
    delete globalThis.evoViewAsNotice;
    delete globalThis.evoViewAsReader;
  }
});

const ORIGIN = "https://crm.example.test";

function page(answer, { mark = false } = {}) {
  const state = { mark: false, refused: 0, sent: 0 };
  const send = async () => { state.sent += 1; state.mark = mark; return answer(); };
  state.fetch = viewAsPageFetch(send, {
    origin: ORIGIN,
    takeRefusal: () => { const was = state.mark; state.mark = false; return was; },
    refused: () => { state.refused += 1; },
  });
  return state;
}

/** Пришёл ли ответ: удержанный запрос не отвечает никогда. */
const answered = (promise) => Promise.race([promise.then(() => true), new Promise((done) => setTimeout(() => done(false), 20))]);
const ACTION = { method: "POST", headers: { "Next-Action": "abc" } };

test("a server action the server refused never reaches the screen; reads and leaving the view pass", async () => {
  const refused = page(() => new Response("flight", { headers: { "x-action-redirect": "/access-denied" } }), { mark: true });
  assert.equal(await answered(refused.fetch("/pipeline", ACTION)), false, "neither a failure text nor the redirect is shown");
  assert.equal(refused.refused, 1);

  const read = page(() => new Response("flight"));
  read.mark = true; // отметка от прошлого запроса не мешает следующему действию
  assert.equal(await answered(read.fetch("/pipeline", ACTION)), true);
  assert.equal(read.refused, 0);

  const navigation = page(() => new Response("ok"), { mark: true });
  assert.equal(await answered(navigation.fetch("/pipeline?q=a")), true);
  assert.equal(navigation.refused, 0);
});

test("a refused API write is held too; what the page sends by itself, other errors and other sites are not", async () => {
  const refusal = () => Response.json({ error: "view_as_read_only" }, { status: 403 });
  const write = page(refusal);
  assert.equal(await answered(write.fetch("/api/v3/contract", { method: "POST" })), false);
  assert.equal(write.refused, 1);
  for (const [answer, url] of [
    [refusal, "/api/v3/inbox/presence"], [refusal, "/api/v3/ai-agent/conversations/c-1/answer"],
    [() => Response.json({ error: "forbidden" }, { status: 403 }), "/api/v3/contract"],
    [refusal, "https://files.example.test/api/upload"],
  ]) {
    const quiet = page(answer);
    assert.equal(await answered(quiet.fetch(url, { method: "POST" })), true, url);
    assert.equal(quiet.refused, 0, url);
  }
});

const VIEWER = { viewOnly: true, systemRole: "staff", presentationRole: null, permissionKeys: [] };

test("a guarded command reports the refusal before it can leave for «нет доступа»", async () => {
  for (const allowed of [true, false]) {
    const seen = [];
    const guards = actionModule("src/lib/platform-guards.ts", {
      "next/navigation": { redirect: (to) => { seen.push("redirect"); throw new Error(to); } },
      "./platform-access.ts": { isStaffPreview: () => false, staffCan: () => allowed, staffCanAccessRoute: () => true },
      "./platform-auth": { resolvePlatformActor: async () => ({ status: "authenticated", actor: VIEWER }) },
      "./platform-route-contract": {},
      "./view-as.ts": { reportViewAsRefusal: async () => { seen.push("refused"); } },
    });
    await assert.rejects(guards.requirePlatformMutationCapability("sales.write", "/pipeline"), /access-denied/u);
    assert.deepEqual(seen, ["refused", "redirect"]);
  }
});

test("while viewing, a notification still opens although its «прочитано» is not saved", async () => {
  const id = TARGET;
  const load = (viewing) => actionModule("src/lib/v3/staff-notification-actions.ts", {
    "@/lib/platform-staff-notifications-contract": { isStaffNotificationId: () => true, isStaffNotificationCursor: () => true },
    "@/lib/v3/staff-notification-source": { markStaffNotificationRead: async () => { throw new Error("read only"); } },
    "@/lib/view-as": { quietViewAs: (work) => work(), viewAsCurrent: async () => viewing },
  });
  assert.deepEqual(await load(TARGET).markStaffNotificationReadAction(id), { ok: true });
  assert.equal((await load(null).markStaffNotificationReadAction(id)).ok, false);
});
