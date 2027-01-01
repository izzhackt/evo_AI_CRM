import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import ts from "typescript";

import * as platformAccess from "../src/lib/platform-access.ts";
import * as caseTaskContract from "../src/lib/platform-admissions-task-contract.ts";
import * as staffTaskContract from "../src/lib/platform-staff-task-contract.ts";
import {
  VIEW_AS_HEADER, parseViewAsState, requestViewAsFetch, setViewAsReader, viewAsAllows, viewAsFetch, viewAsOpensAsSelf, viewAsTarget,
} from "../src/lib/view-as.ts";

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
