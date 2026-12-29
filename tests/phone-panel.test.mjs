// Телефон сотрудника в CRM (владелец 29.12.2026; docs/design/v3/references/2026-12-29-phone-panel.md): чистый контракт окна
// звонка и маршруты без сети и базы. Данные выдуманы. Что решает база (чьи звонки видны, чьё имя, лимиты, привязка):
// supabase/tests/platform_telephony_call_panel.sql. Набор введённого номера: tests/platform-telephony-dial.test.mjs.
import assert from "node:assert/strict";
import test from "node:test";

import { isConnectedPlatformApi } from "../src/lib/platform-route-contract.ts";
import {
  createPhoneCallsHandler, createPhoneLinkHandler, createPhoneStateHandler, phoneRefusal,
} from "../src/lib/server/telephony-phone-route-handlers.ts";
import {
  openPhoneCalls, phoneContactNote, phoneDismissKey, phoneDuration, phonePollDelay, phoneStateText, phoneTabTitle, phoneTitle,
  readPhoneStateBody, readRecentCalls, returnablePhoneCalls, typedPhone, visiblePhoneCalls,
} from "../src/lib/v3/phone.ts";

const ID = (n) => `50000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const contact = { kind: "known", name: "Айжан Тестова", leadId: ID(1), stage: "new", ownerName: "Менеджер Тестов" };
const call = {
  callId: ID(10), direction: "in", phase: "ringing", phone: "+996 700 00 00 01", line: "Продажи", startedAt: "2026-12-29T05:00:00Z",
  acceptedAt: null, endedAt: null, outcome: null, resultCode: null, callbackOn: null, resultEditable: false, linkable: false, contact,
};
const state = { enabled: true, mapped: true, canDial: true, missed: 2, dial: null, calls: [call] };
const actor = { organizationId: ID(100), membershipId: ID(101), systemRole: "staff", presentationRole: null, permissionKeys: ["telephony.call.dial"] };

test("the state keeps what it knows, ignores new fields and drops a call it cannot place", () => {
  const read = readPhoneStateBody({ ...state, later: 1, calls: [{ ...call, later: "x" }, { ...call, phase: "holding" }, { ...call, callId: "7" }, null] });
  assert.equal(read.calls.length, 1);
  assert.deepEqual(read.calls[0], call);
  assert.equal(read.missed, 2);
  for (const off of [null, {}, [], { ...state, enabled: false }]) assert.equal(readPhoneStateBody(off), null);
});

test("a client of another employee has no name, lead or owner even if the answer carried them", () => {
  const read = readPhoneStateBody({ ...state, calls: [{ ...call, contact: { ...contact, kind: "hidden" } }] }).calls[0];
  assert.deepEqual(read.contact, { kind: "hidden", name: null, leadId: null, stage: null, ownerName: null });
  assert.equal(phoneTitle(read), call.phone);
  assert.ok(phoneContactNote(read.contact));
  // Незнакомый вид контакта не притворяется «нет в CRM»: иначе предложили бы создать дубль.
  assert.equal(readPhoneStateBody({ ...state, calls: [{ ...call, contact: { kind: "new_kind" } }] }).calls[0].contact.kind, "hidden");
});

test("an outcome is named only after the PBX said it; an accepted outgoing call never claims that the client answered", () => {
  const words = (phase, direction, outcome = null) => phoneStateText({ phase, direction, outcome });
  assert.notEqual(words("talking", "out"), words("talking", "in"));
  assert.equal(words("ended", "out", null), words("ended", "out", "answered"));
  assert.notEqual(words("ended", "out", "missed"), words("ended", "out", null));
  assert.notEqual(words("ended", "out", "busy"), words("ended", "out", "missed"));
});

test("hiding belongs to the phase: a hidden ringing call comes back as a conversation, a closed one does not", () => {
  const hidden = new Set([phoneDismissKey(call)]);
  assert.equal(openPhoneCalls([call], hidden).length, 0);
  assert.equal(openPhoneCalls([{ ...call, phase: "talking" }], hidden).length, 1);
});

test("«Телефон» returns a hidden live call and one that still owes a result, not a finished one", () => {
  const ended = { ...call, phase: "ended", outcome: "answered", resultEditable: true };
  assert.equal(returnablePhoneCalls([call], []).length, 1);
  assert.equal(returnablePhoneCalls([call], [call]).length, 0);
  assert.equal(returnablePhoneCalls([ended], []).length, 1);
  assert.equal(returnablePhoneCalls([{ ...ended, resultCode: "reached" }], []).length, 0);
  assert.equal(returnablePhoneCalls([{ ...ended, resultEditable: false }], []).length, 0);
});

test("one finished call at most is on screen, and none while a call is live or being dialled", () => {
  const older = { ...call, callId: ID(11), phase: "ended", startedAt: "2026-12-29T05:01:00Z" };
  const newer = { ...call, callId: ID(12), phase: "ended", startedAt: "2026-12-29T05:03:00Z" };
  assert.deepEqual(visiblePhoneCalls([older, newer], false), [newer]);
  assert.deepEqual(visiblePhoneCalls([older, newer], true), []);
  assert.deepEqual(visiblePhoneCalls([older, call, newer], false), [call]);
});

test("the tab title speaks only while an incoming call rings", () => {
  assert.match(phoneTabTitle([call]), /Айжан Тестова/u);
  assert.equal(phoneTabTitle([{ ...call, phase: "talking" }]), null);
  assert.equal(phoneTabTitle([]), null);
});

test("the poll is quick while visible, slower hidden, and backs off after failures up to a minute", () => {
  const delay = (visible, active, failures = 0) => phonePollDelay({ visible, active, failures });
  assert.ok(delay(true, true) <= delay(true, false));
  assert.ok(delay(true, false) < delay(false, false));
  assert.equal(delay(true, false, 1), 2 * delay(true, false));
  assert.equal(delay(true, false, 50), 60_000);
});

test("a typed value is a number to dial or a name to search", () => {
  for (const value of ["0700 00 00 01", "+996 (700) 00-00-01", "996700000001"]) assert.ok(typedPhone(value), value);
  for (const value of ["", "112", "Айжан", "0700 Айжан", "+9967000000011223344", "++996700000001"]) assert.equal(typedPhone(value), null, value);
});

test("durations read as a clock and never go negative", () => {
  assert.deepEqual([-3, 42, 725, 3729].map(phoneDuration), ["0:00", "0:42", "12:05", "1:02:09"]);
});

test("recent calls: a broken row is skipped, a foreign shape is a failure", () => {
  const row = { callId: ID(11), direction: "in", kind: "missed", startedAt: call.startedAt, phone: call.phone, talkSeconds: null, open: true, contact };
  assert.deepEqual(readRecentCalls([row, { ...row, kind: "?" }]), [row]);
  assert.equal(readRecentCalls({ calls: [] }), null);
});

function harness(overrides = {}, who = { status: "active", actor }) {
  const seen = [];
  return {
    seen,
    dependencies: {
      resolve: async () => who,
      state: async () => { seen.push("state"); return { status: "ok", value: readPhoneStateBody(state) }; },
      calls: async () => { seen.push("calls"); return { status: "ok", value: [] }; },
      link: async (_actor, callId) => { seen.push(callId); return { status: "ok", value: "linked" }; },
      release: () => null,
      ...overrides,
    },
  };
}
const URLS = { state: "https://crm.example.test/api/v3/telephony/phone", calls: "https://crm.example.test/api/v3/telephony/calls" };
const get = (url) => new Request(url);
const post = (origin = "https://crm.example.test") => new Request(`${URLS.calls}/${ID(10)}/link`, { method: "POST", headers: { host: "crm.example.test", ...(origin ? { origin } : {}) } });
const at = (callId) => ({ params: Promise.resolve({ callId }) });

test("route: the state answer is what the page reads back, uncached", async () => {
  const { dependencies } = harness();
  const response = await createPhoneStateHandler(dependencies)(get(URLS.state));
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /no-store/u);
  const body = await response.json();
  assert.deepEqual(readPhoneStateBody(body.phone), readPhoneStateBody(state));
  assert.ok(Number.isFinite(Date.parse(body.now)));
});

test("route: a switched-off phone answers null, so the page stops asking", async () => {
  const { dependencies } = harness({ state: async () => ({ status: "ok", value: null }) });
  assert.equal((await (await createPhoneStateHandler(dependencies)(get(URLS.state))).json()).phone, null);
});

test("route: no session, no right, a role preview and «Смотреть как» never reach the database", async () => {
  const cases = [
    [{ status: "anonymous" }, 401], [{ status: "invalid" }, 503],
    [{ status: "active", actor: { ...actor, permissionKeys: [] } }, 403],
    [{ status: "active", actor: { ...actor, viewOnly: true } }, 403],
    [{ status: "active", actor: { ...actor, systemRole: "admin", presentationRole: "sales" } }, 403],
  ];
  for (const [who, status] of cases) {
    const { dependencies, seen } = harness({}, who);
    assert.equal((await createPhoneStateHandler(dependencies)(get(URLS.state))).status, status);
    assert.equal((await createPhoneCallsHandler(dependencies)(get(URLS.calls))).status, status);
    assert.equal((await createPhoneLinkHandler(dependencies)(post(), at(ID(10)))).status, status);
    assert.deepEqual(seen, []);
  }
});

test("route: linking needs the own site and a call id; database refusals keep their meaning", async () => {
  const { dependencies, seen } = harness();
  const link = createPhoneLinkHandler(dependencies);
  assert.equal((await link(post("https://evil.example.test"), at(ID(10)))).status, 403);
  assert.equal((await link(post(), at("nope"))).status, 400);
  assert.deepEqual(seen, []);
  assert.equal((await link(post(), at(ID(10)))).status, 200);
  assert.deepEqual(seen, [ID(10)]);
  for (const [code, status] of [["42501", 403], ["55000", 409], ["P0002", 404], ["XX000", 503]]) {
    const refused = harness({ link: async () => phoneRefusal({ code }), state: async () => phoneRefusal({ code }) });
    assert.equal((await createPhoneLinkHandler(refused.dependencies)(post(), at(ID(10)))).status, status);
    assert.equal((await createPhoneStateHandler(refused.dependencies)(get(URLS.state))).status, status);
  }
  const broken = harness({ state: async () => { throw new Error("secret"); } });
  const response = await createPhoneStateHandler(broken.dependencies)(get(URLS.state));
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /secret/u);
});

test("the proxy lets exactly these paths through", () => {
  for (const path of ["/api/v3/telephony/phone", "/api/v3/telephony/calls", `/api/v3/telephony/calls/${ID(10)}/link`]) assert.equal(isConnectedPlatformApi(path), true, path);
  for (const path of ["/api/v3/telephony/phone/", "/api/v3/telephony/phones", `/api/v3/telephony/calls/${ID(10)}`, "/api/v3/telephony/calls/x/link", `/api/v3/telephony/calls/${ID(10)}/link/1`]) {
    assert.equal(isConnectedPlatformApi(path), false, path);
  }
});
