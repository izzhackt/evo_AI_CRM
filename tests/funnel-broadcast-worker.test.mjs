// Funnel broadcast pass (migration 483): the real orchestrator and workflow parsers over a fake database client and a fake
// Wazzup provider - nothing here can reach the network or send a message - and the bundle the image runs.
// node --conditions=react-server --experimental-strip-types --test tests/funnel-broadcast-worker.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { build } from "esbuild";

import { runFunnelBroadcastPass } from "../src/lib/server/funnel-broadcast-worker.ts";
import { PlatformWazzupProviderError } from "../src/lib/server/platform-wazzup-provider.ts";

const ORG = "10000000-0000-4000-8000-000000000001";
const CONV = "20000000-0000-4000-8000-000000000001";
const SOURCE = "30000000-0000-4000-8000-000000000001";
const AUTH = "a0000000-0000-4000-8000-000000000001";
const WORK = "b0000000-0000-4000-8000-000000000001";
const ATTEMPT = "c0000000-0000-4000-8000-000000000001";
const OUT = "d0000000-0000-4000-8000-000000000001";
const MEMBER = "e0000000-0000-4000-8000-000000000001";
const CHANNEL = "77500000-0000-4000-8000-0000000000c1";
const CHAT = "996555000001";
const TEXT = "Здравствуйте! Набор на весну открыт.";
const SHA = "a".repeat(64);
const NOW = "2026-12-27T10:00:00.123456+00:00";

const ENVIRONMENT = Object.freeze({
  EVO_PLATFORM_ORGANIZATION_ID: ORG,
  NEXT_PUBLIC_SUPABASE_URL: "https://supabase.example.invalid",
  EVO_PLATFORM_SUPABASE_SECRET_KEY: "sb_secret_funnel_broadcast_test_key_0001",
});

const authorizationRow = () => ({
  organization_id: ORG, manual_send_authorization_id: AUTH, communication_conversation_id: CONV, source_message_id: SOURCE,
  ai_draft_id: null, final_text: TEXT, final_text_sha256: SHA, authorized_by_membership_id: MEMBER, state: "manual_send_authorized",
  requested_by_membership_id: MEMBER, work_item_id: WORK, work_state: "queued", queue_message_id: "7", business_key_sha256: SHA,
  waha_readiness: "ready", waha_readiness_evidence_kind: "provider_observed", waha_readiness_fresh: true, waha_readiness_observed_at: NOW,
});
const claimRow = () => ({
  claimed: true, transport: "wazzup", organization_id: ORG, work_item_id: WORK, requested_work_item_id: WORK, attempt_id: ATTEMPT,
  kind: "manual_whatsapp_send", manual_send_authorization_id: AUTH, conversation_id: CONV, source_message_id: SOURCE,
  wazzup_channel_id: CHANNEL, raw_chat_id: CHAT, final_text: TEXT, final_text_sha256: SHA,
  attempt_number: 1, max_attempts: 1, lease_expires_at: NOW, queue_payload_is_pointer_only: true,
});
const answer = (data) => ({ data, error: null });
const sendTick = (authorization = authorizationRow()) =>
  answer({ status: "send", broadcast_id: randomUUID(), recipient_id: randomUUID(), authorization });
const finishAnswer = (args) => answer({
  organization_id: ORG, work_item_id: WORK, attempt_id: ATTEMPT, outcome: args.p_outcome, automatic_retry_allowed: false,
  communication_message_id: args.p_outcome === "succeeded" ? OUT : null, provider_identity_private: true,
});

/** A database that answers each function once, and a provider that records what it was asked to send. */
function world({ tick, claim = answer(claimRow()), finish = finishAnswer, send = async () => ({ providerMessageId: "wz-1", providerObservedAt: NOW }) } = {}) {
  const calls = [];
  const sent = [];
  const client = {
    schema: () => ({
      rpc: async (fn, args) => {
        calls.push({ fn, args });
        if (fn === "funnel_broadcast_tick_v1") return tick;
        if (fn === "claim_manual_whatsapp_send_item") return claim;
        if (fn === "finish_manual_wazzup_send_v1") return finish(args);
        throw new Error(`unexpected database function ${fn}`);
      },
    }),
  };
  const dependencies = {
    environment: ENVIRONMENT,
    createServiceClient: () => client,
    send: { resolveWazzupProvider: async () => ({ sendText: async (input) => { sent.push(input); return send(input); } }) },
    randomId: randomUUID,
  };
  return { calls, sent, run: () => runFunnelBroadcastPass(dependencies), functions: () => calls.map((call) => call.fn) };
}

function assertNoClientData(log) {
  const line = JSON.stringify(log);
  for (const value of [ORG, CONV, SOURCE, AUTH, WORK, ATTEMPT, OUT, CHANNEL, CHAT, TEXT, SHA]) assert.ok(!line.includes(value), line);
}

test("idle: one database call, the reason word in the log, nothing claimed or sent", async () => {
  const idle = world({ tick: answer({ status: "idle", reason: "outside_hours" }) });
  assert.deepEqual(await idle.run(), { exitCode: 0, log: { event: "funnel_broadcast", status: "idle", reason: "outside_hours" } });
  assert.deepEqual(idle.functions(), ["funnel_broadcast_tick_v1"]);
  assert.equal(idle.calls[0].args.p_organization_id, ORG);
  assert.match(idle.calls[0].args.p_request_id, /^[0-9a-f-]{36}$/u);
  assert.deepEqual(idle.sent, []);
  // A reason that is not a fixed word is never copied into the log.
  const odd = world({ tick: answer({ status: "idle", reason: `чат ${CHAT}` }) });
  assert.deepEqual((await odd.run()).log, { event: "funnel_broadcast", status: "idle", reason: "unknown" });
});

test("send: claimed once, sent once as a plain message, recorded; the log holds no data of the client", async () => {
  const pass = world({ tick: sendTick() });
  const report = await pass.run();
  assert.deepEqual(report, { exitCode: 0, log: { event: "funnel_broadcast", status: "send", outcome: "sent" } });
  assert.deepEqual(pass.functions(), ["funnel_broadcast_tick_v1", "claim_manual_whatsapp_send_item", "finish_manual_wazzup_send_v1"]);
  assert.deepEqual(pass.sent, [{ channelId: CHANNEL, chatId: CHAT, text: TEXT, crmMessageId: WORK }]);
  assert.equal(pass.calls[1].args.p_work_item_id, WORK);
  assert.equal(pass.calls[1].args.p_organization_id, ORG);
  assert.equal(pass.calls[2].args.p_outcome, "succeeded");
  assert.equal(pass.calls[2].args.p_authorization_id, AUTH);
  assertNoClientData(report.log);
});

test("a refused or unknown provider answer is recorded as such and never retried", async () => {
  for (const [code, disposition, outcome, word] of [
    ["message_rejected", "failed", "terminal_error", "failed"],
    ["provider_timeout", "unknown", "unknown_result", "unknown"],
  ]) {
    const pass = world({ tick: sendTick(), send: async () => { throw new PlatformWazzupProviderError(code, disposition); } });
    const report = await pass.run();
    assert.deepEqual(report, { exitCode: 0, log: { event: "funnel_broadcast", status: "send", outcome: word } });
    assert.equal(pass.sent.length, 1);
    const finish = pass.calls.filter((call) => call.fn === "finish_manual_wazzup_send_v1");
    assert.equal(finish.length, 1);
    assert.deepEqual([finish[0].args.p_outcome, finish[0].args.p_error_code], [outcome, code]);
    assertNoClientData(report.log);
  }
});

test("a claim that does not apply or is refused sends nothing and records nothing", async () => {
  const gone = world({ tick: sendTick(), claim: answer({ claimed: false, queue: "platform_work_v1", requested_work_item_id: WORK }) });
  assert.deepEqual(await gone.run(), { exitCode: 0, log: { event: "funnel_broadcast", status: "send", outcome: "not_claimed" } });
  const ahead = world({
    tick: sendTick(),
    claim: { data: null, error: { code: "55000", message: "Requested manual-send work is not the next eligible item" } },
  });
  assert.deepEqual(await ahead.run(), { exitCode: 1, log: { event: "funnel_broadcast", status: "send", outcome: "incomplete" } });
  for (const pass of [gone, ahead]) {
    assert.deepEqual(pass.sent, []);
    assert.deepEqual(pass.functions(), ["funnel_broadcast_tick_v1", "claim_manual_whatsapp_send_item"]);
  }
});

test("a result that cannot be recorded stays with the database: one provider call, no second try", async () => {
  const pass = world({ tick: sendTick(), finish: () => ({ data: null, error: { code: "08006", message: `lost ${CHAT}` } }) });
  const report = await pass.run();
  assert.deepEqual(report, { exitCode: 1, log: { event: "funnel_broadcast", status: "send", outcome: "incomplete" } });
  assert.equal(pass.sent.length, 1);
  assertNoClientData(report.log);
});

test("recover: only the exact claim of the expired item, never a provider call", async () => {
  const recover = answer({ status: "recover", recipient_id: randomUUID(), work_item_id: WORK });
  // The database answers the converted lease with keys no claimed item has; a claimed item would not be sent either.
  for (const claim of [
    answer({ claimed: false, lease_expired_without_result: true, work_item_id: WORK, requested_work_item_id: WORK }),
    answer(claimRow()),
  ]) {
    const pass = world({ tick: recover, claim });
    assert.deepEqual(await pass.run(), { exitCode: 0, log: { event: "funnel_broadcast", status: "recover" } });
    assert.deepEqual(pass.functions(), ["funnel_broadcast_tick_v1", "claim_manual_whatsapp_send_item"]);
    assert.equal(pass.calls[1].args.p_work_item_id, WORK);
    assert.deepEqual(pass.sent, []);
  }
  const broken = world({ tick: answer({ status: "recover", work_item_id: "x" }) });
  assert.equal((await broken.run()).log.reason, "unexpected_answer");
  assert.deepEqual(broken.functions(), ["funnel_broadcast_tick_v1"]);
});

test("a tick answer that is not the contract, or a database failure, sends nothing", async () => {
  const extraKey = { ...authorizationRow(), recipient_phone: CHAT };
  const missingKey = authorizationRow();
  delete missingKey.work_item_id;
  const cases = [
    [{ data: null, error: { code: "57014", message: "canceled" } }, "database"],
    [answer(null), "database"],
    [answer({ status: "later" }), "unexpected_answer"],
    [sendTick(extraKey), "unexpected_answer"],
    [sendTick(missingKey), "unexpected_answer"],
    [sendTick({ ...authorizationRow(), work_state: "leased" }), "unexpected_answer"],
    [sendTick({ ...authorizationRow(), waha_readiness_fresh: false }), "unexpected_answer"],
    [sendTick({ ...authorizationRow(), organization_id: randomUUID() }), "unexpected_answer"],
  ];
  for (const [tick, reason] of cases) {
    const pass = world({ tick });
    assert.deepEqual(await pass.run(), { exitCode: 1, log: { event: "funnel_broadcast", status: "failed", reason } });
    assert.deepEqual(pass.functions(), ["funnel_broadcast_tick_v1"]);
    assert.deepEqual(pass.sent, []);
  }
});

test("without a backend configuration the pass fails by a word and opens no client", async () => {
  let opened = 0;
  const report = await runFunnelBroadcastPass({
    environment: { ...ENVIRONMENT, EVO_PLATFORM_SUPABASE_SECRET_KEY: "" },
    createServiceClient: () => { opened += 1; return {}; },
    send: {},
    randomId: randomUUID,
  });
  assert.deepEqual(report, { exitCode: 1, log: { event: "funnel_broadcast", status: "failed", reason: "backend_not_configured" } });
  assert.equal(opened, 0);
});

const root = new URL("..", import.meta.url).pathname;
const read = (path) => readFileSync(join(root, path), "utf8");

test("the bundle of the image is self-contained and prints one line of words, without a stack", async () => {
  const directory = mkdtempSync(join(tmpdir(), "funnel-broadcast-"));
  try {
    const outfile = join(directory, "funnel-broadcast.mjs");
    await build({
      absWorkingDir: root, entryPoints: ["scripts/maintenance/funnel-broadcast.mjs"], outfile, bundle: true, platform: "node",
      format: "esm", target: "node22", conditions: ["react-server"],
      banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" }, logLevel: "silent",
    });
    const run = (env) => spawnSync(process.execPath, [outfile], { env: { PATH: process.env.PATH ?? "", ...env }, encoding: "utf8", cwd: directory, timeout: 60_000 });
    const bare = run({});
    assert.equal(bare.status, 1, bare.stderr);
    assert.deepEqual(JSON.parse(bare.stdout), { event: "funnel_broadcast", status: "failed", reason: "backend_not_configured" });
    assert.equal(bare.stderr, "");
    // A database that does not answer (a closed loopback port): the real client of the bundle, one line, no detail of the error.
    const offline = run({ ...ENVIRONMENT, NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:9" });
    assert.equal(offline.status, 1, offline.stderr);
    assert.deepEqual(JSON.parse(offline.stdout), { event: "funnel_broadcast", status: "failed", reason: "database" });
    assert.equal(offline.stderr, "");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the host timer runs the file the image carries and the build produces", () => {
  assert.match(read("deploy/whatsapp-broadcast/evo-funnel-broadcast.service"), /^ExecStart=\/usr\/bin\/docker exec evo-crm-app-1 node \/app\/funnel-broadcast\.mjs$/mu);
  assert.match(read("deploy/whatsapp-broadcast/evo-funnel-broadcast.timer"), /^Unit=evo-funnel-broadcast\.service$/mu);
  assert.match(read("Dockerfile"), /^COPY --from=builder --chown=nextjs:nodejs --chmod=0555 \/app\/\.next\/funnel-broadcast\.mjs \.\/funnel-broadcast\.mjs$/mu);
  const scripts = JSON.parse(read("package.json")).scripts;
  assert.match(scripts.build, /&& npm run build:funnel-broadcast( |$)/u);
  assert.equal(scripts["build:funnel-broadcast"], "node scripts/maintenance/build-funnel-broadcast.mjs");
  assert.match(read("scripts/maintenance/build-funnel-broadcast.mjs"), /outfile: "\.next\/funnel-broadcast\.mjs"/u);
});
