import assert from "node:assert/strict";
import test from "node:test";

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
