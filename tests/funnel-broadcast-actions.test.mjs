// Server actions of the funnel broadcast (migration 481): the real module bundled with a fake signed-in actor and a fake
// database client. What the database itself allows is proven by supabase/tests/platform_funnel_broadcast.sql.
// node --conditions=react-server --experimental-strip-types --test tests/funnel-broadcast-actions.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build } from "esbuild";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const FAKE = "const fake = () => globalThis.__funnelBroadcast;";
const STUBS = {
  "platform-guards": `${FAKE} export const requirePlatformStaffActor = async () => fake().actor();`,
  "server": `${FAKE} export const createSupabaseServerClient = async () => fake().client();`,
  "server-only": "",
};
const dir = mkdtempSync(join(tmpdir(), "funnel-broadcast-actions-"));
after(() => rmSync(dir, { recursive: true, force: true }));
await build({
  entryPoints: [root("src/lib/funnel-broadcast-actions.ts")], outfile: join(dir, "actions.mjs"), bundle: true, format: "esm",
  platform: "node", logLevel: "silent",
  plugins: [{
    name: "stubs",
    setup(b) {
      b.onResolve({ filter: /(platform-guards|supabase\/server|^server-only)(\.ts)?$/ },
        (args) => ({ path: args.path.split("/").at(-1).replace(/\.ts$/u, ""), namespace: "stub" }));
      b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: STUBS[args.path], loader: "js" }));
    },
  }],
});
const actions = await import(pathToFileURL(join(dir, "actions.mjs")).href);

const id = (n) => `${n}0000000-0000-4000-8000-000000000001`;
const ORG = id(1);
const ADMIN = { organizationId: ORG, systemRole: "admin", presentationRole: null, permissionKeys: [] };
const SALES = { organizationId: ORG, systemRole: "staff", presentationRole: null, permissionKeys: ["lead.read", "lead.sales.workflow.manage"] };
const PREVIEW = { ...ADMIN, presentationRole: "sales" };
const CREATE = { leadIds: [id(2), id(3)], text: "Здравствуйте!", requestId: id(4) };

function world({ actor = ADMIN, answer = () => ({ data: null, error: null }) } = {}) {
  const calls = [];
  globalThis.__funnelBroadcast = {
    actor: () => actor,
    client: () => ({ schema: (schema) => ({ rpc: async (fn, args) => { calls.push({ schema, fn, args }); return answer(fn, args); } }) }),
  };
  return calls;
}

const ALL = [
  () => actions.readFunnelBroadcastStateAction(),
  () => actions.readFunnelBroadcastEligibilityAction(),
  () => actions.createFunnelBroadcastAction(CREATE),
  () => actions.controlFunnelBroadcastAction({ broadcastId: id(5), action: "stop" }),
  () => actions.setFunnelBroadcastEnabledAction({ enabled: true }),
];

test("the screen gets exactly the five actions", () => {
  assert.deepEqual(Object.keys(actions).sort(), [
    "controlFunnelBroadcastAction", "createFunnelBroadcastAction", "readFunnelBroadcastEligibilityAction",
    "readFunnelBroadcastStateAction", "setFunnelBroadcastEnabledAction",
  ]);
});

test("only a real administrator outside a role preview reaches the database", async () => {
  for (const actor of [SALES, PREVIEW]) {
    const calls = world({ actor });
    for (const act of ALL) assert.deepEqual(await act(), { ok: false, code: "forbidden" });
    assert.deepEqual(calls, []);
  }
});

test("state and eligibility: the administrator's own organisation, parsed answers", async () => {
  const state = {
    enabled: true, sender_online: true, channel_ready: true, daily_limit: 50, sent_today: 3, window_start_hour: 9, window_end_hour: 20,
    broadcast: null, extra: "ignored",
  };
  const calls = world({ answer: (fn) => ({ data: fn === "funnel_broadcast_state_v1" ? state : { lead_ids: [id(2), id(3)], waiting_lead_ids: [id(5)] }, error: null }) });
  assert.deepEqual(await actions.readFunnelBroadcastStateAction(), { ok: true, value: {
    enabled: true, senderOnline: true, channelReady: true, dailyLimit: 50, sentToday: 3, windowStartHour: 9, windowEndHour: 20, broadcast: null,
  } });
  assert.deepEqual(await actions.readFunnelBroadcastEligibilityAction(),
    { ok: true, value: { leadIds: [id(2), id(3)], waitingLeadIds: [id(5)] } });
  assert.deepEqual(calls, [
    { schema: "platform", fn: "funnel_broadcast_state_v1", args: { p_organization_id: ORG } },
    { schema: "platform", fn: "funnel_broadcast_eligible_leads_v1", args: { p_organization_id: ORG } },
  ]);
});

test("create sends the trimmed text with plain line breaks, the chosen leads and the browser's request id", async () => {
  const calls = world({ answer: () => ({ data: { broadcast_id: id(6), queued: 1, skipped: 1 }, error: null }) });
  const upper = "ABCDEF00-0000-4000-8000-000000000001";
  const result = await actions.createFunnelBroadcastAction({ leadIds: [id(2), upper], text: "  Добрый день.\r\nЭто EVO.  ", requestId: id(4) });
  assert.deepEqual(result, { ok: true, value: { broadcastId: id(6), queued: 1, skipped: 1 } });
  assert.deepEqual(calls, [{ schema: "platform", fn: "funnel_broadcast_create_v1", args: {
    p_organization_id: ORG, p_lead_ids: [id(2), upper.toLowerCase()], p_text: "Добрый день.\nЭто EVO.", p_request_id: id(4),
  } }]);
});

test("control and the switch name the action, get a fresh request id and return no value", async () => {
  const calls = world({ answer: (fn, args) => ({ data: fn === "funnel_broadcast_switch_v1" ? { enabled: args.p_enabled } : { status: "paused" }, error: null }) });
  for (const action of ["pause", "resume", "stop"]) {
    assert.deepEqual(await actions.controlFunnelBroadcastAction({ broadcastId: id(5), action }), { ok: true, value: null });
  }
  for (const enabled of [true, false]) {
    assert.deepEqual(await actions.setFunnelBroadcastEnabledAction({ enabled }), { ok: true, value: null });
  }
  assert.deepEqual(calls.map((call) => [call.fn, call.args.p_action ?? call.args.p_enabled]), [
    ["funnel_broadcast_control_v1", "pause"], ["funnel_broadcast_control_v1", "resume"], ["funnel_broadcast_control_v1", "stop"],
    ["funnel_broadcast_switch_v1", true], ["funnel_broadcast_switch_v1", false],
  ]);
  for (const call of calls) {
    assert.equal(call.args.p_organization_id, ORG);
    assert.match(call.args.p_request_id, /^[0-9a-f-]{36}$/u);
  }
  assert.equal(calls[0].args.p_broadcast_id, id(5));
  assert.equal(new Set(calls.map((call) => call.args.p_request_id)).size, calls.length);
});

test("malformed input is refused before the database is asked", async () => {
  const many = Array.from({ length: 4_001 }, (_, index) => `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`);
  const cases = [
    () => actions.createFunnelBroadcastAction(null),
    () => actions.createFunnelBroadcastAction({ ...CREATE, leadIds: [] }),
    () => actions.createFunnelBroadcastAction({ ...CREATE, leadIds: many }),
    () => actions.createFunnelBroadcastAction({ ...CREATE, leadIds: [id(2), id(2)] }),
    () => actions.createFunnelBroadcastAction({ ...CREATE, leadIds: [id(2), "lead"] }),
    () => actions.createFunnelBroadcastAction({ ...CREATE, leadIds: id(2) }),
    () => actions.createFunnelBroadcastAction({ ...CREATE, text: "   " }),
    () => actions.createFunnelBroadcastAction({ ...CREATE, text: "а".repeat(3_001) }),
    () => actions.createFunnelBroadcastAction({ ...CREATE, text: "a\u0007b" }),
    () => actions.createFunnelBroadcastAction({ ...CREATE, text: "📎 прайс.pdf" }),
    () => actions.createFunnelBroadcastAction({ ...CREATE, requestId: "1" }),
    () => actions.createFunnelBroadcastAction({ ...CREATE, organizationId: ORG }),
    () => actions.createFunnelBroadcastAction({ leadIds: CREATE.leadIds, text: CREATE.text }),
    () => actions.controlFunnelBroadcastAction({ broadcastId: id(5), action: "delete" }),
    () => actions.controlFunnelBroadcastAction({ broadcastId: "x", action: "stop" }),
    () => actions.controlFunnelBroadcastAction({ broadcastId: id(5), action: "stop", force: true }),
    () => actions.setFunnelBroadcastEnabledAction({ enabled: "true" }),
    () => actions.setFunnelBroadcastEnabledAction({}),
    () => actions.setFunnelBroadcastEnabledAction(undefined),
  ];
  const calls = world();
  for (const [index, act] of cases.entries()) assert.deepEqual(await act(), { ok: false, code: "invalid" }, `case ${index}`);
  assert.deepEqual(calls, []);
});

test("a database error becomes a fixed code; its text never reaches the screen", async () => {
  const cases = [
    [{ code: "42501", message: "admin authority required" }, "forbidden"],
    [{ code: "55000", message: "funnel_broadcast_disabled" }, "disabled"],
    [{ code: "55000", message: "funnel_broadcast_sender_offline" }, "sender_offline"],
    [{ code: "55000", message: "funnel_broadcast_busy" }, "busy"],
    [{ code: "55000", message: "ERROR: funnel_broadcast_no_recipients (private detail 996555000001)" }, "no_recipients"],
    [{ code: "22023", message: "funnel_broadcast_invalid" }, "invalid"],
    [{ code: "55000", message: "funnel_broadcast_something_else 996555000001" }, "unavailable"],
    [{ code: "23505", message: "duplicate key value violates funnel_broadcasts_pkey" }, "unavailable"],
    [{}, "unavailable"],
  ];
  for (const [error, code] of cases) {
    world({ answer: () => ({ data: null, error }) });
    for (const act of ALL) {
      const result = await act();
      assert.deepEqual(result, { ok: false, code }, String(error.message));
    }
  }
  world({ answer: () => { throw new Error("socket closed for 996555000001"); } });
  for (const act of ALL) assert.deepEqual(await act(), { ok: false, code: "unavailable" });
});

test("an answer that is not the contract is unavailable, not success", async () => {
  for (const data of [null, "ok", [], {}]) {
    world({ answer: () => ({ data, error: null }) });
    for (const act of ALL) assert.deepEqual(await act(), { ok: false, code: "unavailable" }, JSON.stringify(data));
  }
  // The switch answers with the value it wrote; another value is not a confirmation.
  world({ answer: () => ({ data: { enabled: false }, error: null }) });
  assert.deepEqual(await actions.setFunnelBroadcastEnabledAction({ enabled: true }), { ok: false, code: "unavailable" });
});
