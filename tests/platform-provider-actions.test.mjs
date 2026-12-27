// Серверные действия чата «Продажи → WhatsApp» (решение владельца 06.10.2026,
// миграция 266). Поведение отправки и проверки доказывает настоящая цепочка
// Postgres (supabase/tests/platform_whatsapp_chat_replies.sql); здесь —
// поведение самих действий (подменённые вход, база и провайдер) и контракт
// исходника для ключа v2, захвата и проверки результата.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const source = readFileSync(
  new URL("../src/lib/platform-provider-actions.ts", import.meta.url),
  "utf8",
);

// Настоящий модуль действий, собранный с подменёнными входом, базой и провайдером: никуда ничего не уходит.
const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const FAKE = "const fake = () => globalThis.__chatActions;";
const STUBS = {
  "platform-guards": `${FAKE} export const requirePlatformMutationCapability = async (...args) => fake().capability(...args);`,
  "platform-communications": `${FAKE} export const getPlatformWhatsAppChatState = async () => fake().state();`,
  "platform-provider-workflows": `${FAKE} export class PlatformManualSendRefusedError extends Error {}
    export const claimManualWhatsAppSendItem = async () => {};
    export const requestManualWhatsAppSendWithAuthorization = async (client, input) => fake().authorize(input);`,
  "platform-provider-orchestrator": `${FAKE} export const executePlatformManualWhatsAppReconciliation = async (...args) => fake().reconcile(...args);
    export const executePlatformManualWhatsAppSend = async (client, input) => fake().execute(input);`,
  "platform-supabase-backend-config": `export const getPlatformSupabaseBackendConfig = () => ({});`,
  "platform-supabase-service-client": `export const createPlatformSupabaseServiceClient = () => ({});`,
  "server": `${FAKE} export const createSupabaseServerClient = async () => fake().client;`,
  "server-only": "",
  // Только для решения по черновику агента (drafts.ts): шаг портала и клиент Claude здесь не нужны.
  "whatsapp-send": `export const aiAgentSendStepId = () => "";`,
  "anthropic": `export const createAnthropicClient = () => null;`,
};
const dir = mkdtempSync(join(tmpdir(), "chat-actions-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const load = async (entry, outfile) => {
  await build({
    entryPoints: [root(entry)], outfile: join(dir, outfile), bundle: true, format: "esm",
    platform: "node", logLevel: "silent",
    plugins: [{
      name: "stubs",
      setup(b) {
        b.onResolve({ filter: /(platform-guards|platform-communications|platform-provider-workflows|platform-provider-orchestrator|platform-supabase-backend-config|platform-supabase-service-client|supabase\/server|^server-only|\.\/whatsapp-send|\.\/anthropic)(\.ts)?$/ },
          (args) => ({ path: args.path.split("/").at(-1).replace(/\.ts$/, ""), namespace: "stub" }));
        b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: STUBS[args.path], loader: "js" }));
      },
    }],
  });
  return import(pathToFileURL(join(dir, outfile)).href);
};
const actions = await load("src/lib/platform-provider-actions.ts", "actions.mjs");
const drafts = await load("src/lib/server/ai-agents/drafts.ts", "drafts.mjs");

const id = (n) => `${n}0000000-0000-4000-8000-000000000001`;
const CLICK = { conversationId: id(2), sourceMessageId: id(3), requestId: id(4) };
const CAPTION = "📎 Выдуманный файл.pdf";

function world({ prepared = { data: { finalText: CAPTION }, error: null }, attempts = [] } = {}) {
  const log = { capability: [], prepare: [], authorize: [], execute: [] };
  globalThis.__chatActions = {
    capability: (...args) => { log.capability.push(args); return { organizationId: id(1) }; },
    client: { schema: () => ({ rpc: async (fn, args) => { log.prepare.push({ fn, args }); return prepared; } }) },
    state: () => ({ attempts, latestInboundMessageId: CLICK.sourceMessageId }),
    authorize: (input) => { log.authorize.push(input); return { workItemId: id(8) }; },
    execute: (input) => {
      log.execute.push(input);
      return { status: "finished", result: { outcome: "succeeded", workItemId: id(8), attemptId: id(9), communicationMessageId: id(9) } };
    },
    reconcile: () => { throw new Error("not in this test"); },
  };
  return log;
}

test("three actions; the browser cannot add a recipient or a link, and nothing is touched on a bad intent", async () => {
  assert.deepEqual(Object.keys(actions).sort(),
    ["reconcilePlatformWhatsAppSendAction", "sendPlatformWhatsAppFileAction", "sendPlatformWhatsAppMessageAction"]);
  for (const [name, input] of [
    ["sendPlatformWhatsAppMessageAction", { ...CLICK, text: "Здравствуйте", recipient: "996555000001" }],
    ["sendPlatformWhatsAppFileAction", { ...CLICK, nodeId: id(5), contentUri: "https://storage.example.invalid/a.pdf" }],
    ["reconcilePlatformWhatsAppSendAction", {}],
  ]) {
    const log = world();
    assert.equal((await actions[name](input)).status, "invalid", name);
    assert.deepEqual(log.capability, [["messaging.send", "/inbox"]], `${name}: send capability, never in a role preview`);
    assert.deepEqual([...log.prepare, ...log.authorize, ...log.execute], []);
  }
});

test("a file click: the database names the caption, then the same authorized send as a text, under the same click id", async () => {
  const queued = [{ workItemId: id(8), status: "queued", attemptId: null, claimedAt: null }];
  const text = world({ attempts: queued });
  assert.equal((await actions.sendPlatformWhatsAppMessageAction({ ...CLICK, text: CAPTION })).status, "sent");
  const file = world({ attempts: queued });
  assert.equal((await actions.sendPlatformWhatsAppFileAction({ ...CLICK, nodeId: id(5) })).status, "sent");
  assert.deepEqual(file.prepare, [{ fn: "quick_reply_file_send_prepare_v1", args: {
    p_organization_id: id(1), p_conversation_id: CLICK.conversationId, p_node_id: id(5), p_request_id: CLICK.requestId,
  } }]);
  assert.deepEqual(file.authorize, text.authorize, "no separate path: the same authorization, sender and idempotency key");
  assert.equal(file.authorize[0].organizationId, id(1));
  assert.equal(file.authorize[0].aiDraftId, null);
  assert.equal(file.execute.length, 1);
});

test("a refused preparation authorizes and sends nothing; a replay of a finished click sends nothing", async () => {
  const gone = world({ prepared: { data: null, error: { code: "P0002" } } });
  assert.equal((await actions.sendPlatformWhatsAppFileAction({ ...CLICK, nodeId: id(5) })).status, "file_gone");
  assert.deepEqual([...gone.authorize, ...gone.execute], []);
  for (const [attempts, status] of [[[], "sent"], [[{ workItemId: id(8), status: "unknown", attemptId: id(9), claimedAt: null }], "unknown"]]) {
    const replay = world({ attempts });
    assert.equal((await actions.sendPlatformWhatsAppFileAction({ ...CLICK, nodeId: id(5) })).status, status);
    assert.deepEqual(replay.execute, []);
  }
});

test("every click is its own work item: the migration-266 v2 key binds the request id", () => {
  const input = JSON.stringify([
    "evo-platform-work-v2",
    "manual_whatsapp_send",
    "11111111-1111-4111-8111-111111111111",
    "22222222-2222-4222-8222-222222222222",
    "33333333-3333-4333-8333-333333333333",
    "staff-authored",
    "44444444-4444-4444-8444-444444444444",
  ]);
  // The same bytes Postgres hashes: array_to_json(ARRAY[...])::TEXT.
  assert.equal(input, '["evo-platform-work-v2","manual_whatsapp_send","11111111-1111-4111-8111-111111111111","22222222-2222-4222-8222-222222222222","33333333-3333-4333-8333-333333333333","staff-authored","44444444-4444-4444-8444-444444444444"]');
  assert.match(createHash("sha256").update(input, "utf8").digest("hex"), /^[0-9a-f]{64}$/u);

  assert.match(source, /JSON\.stringify\(\[[\s\S]*?"evo-platform-work-v2"[\s\S]*?"manual_whatsapp_send"[\s\S]*?organizationId[\s\S]*?conversationId[\s\S]*?sourceMessageId[\s\S]*?"staff-authored"[\s\S]*?requestId[\s\S]*?\]\)/u);
  assert.match(source, /chatReplyBusinessKey\(\s*actor\.organizationId,\s*parsed\.conversationId,\s*parsed\.sourceMessageId,\s*parsed\.requestId/u);
  assert.match(source, /requestId: parsed\.requestId/u);
  assert.match(source, /aiDraftId:\s*null/u);
  assert.doesNotMatch(source, /rawChatId|recipient|WAHA_API_KEY|session_name|phone/iu);
});

test("a replay never claims twice: only a queued item is claimed, a refused claim is retried briefly", () => {
  assert.match(source, /if \(state\.status === "queued"\) \{\s*outcome = await claimAndSend\(actor, parsed\.conversationId, authorization\);/u);
  assert.match(source, /CLAIM_ATTEMPTS = 3/u);
  assert.match(source, /executePlatformManualWhatsAppSend\([\s\S]*?\{ quoteSource: false \}/u, "chat replies do not quote the customer message (D3)");
  assert.match(source, /if \(error instanceof PlatformManualSendRefusedError\) \{\s*return result\(await refusalStatus\(/u);
});

test("a stuck chat drains without a send: an expired lease ahead is settled as unknown by its exact claim", () => {
  // The exact claim of an expired lease never sends (migration 097): it only
  // opens the unknown review, so any member's click may run it.
  assert.match(source, /async function settleExpiredLease\(workItemId: string, organizationId: string\)/u);
  assert.match(source, /attempt\.workItemId !== ownWorkItemId && attempt\.status === "prepared" && leaseOver\(attempt\.claimedAt\)/u);
  assert.match(source, /if \(attempt === 1\) await releaseExpiredHead\(actor, conversationId, authorization\.workItemId\)/u);
  // settleExpiredLease never calls the provider: only the claim RPC.
  const settle = source.slice(source.indexOf("async function settleExpiredLease"), source.indexOf("async function releaseExpiredHead"));
  assert.match(settle, /claimManualWhatsAppSendItem\(createServiceClient\(\)/u);
  assert.doesNotMatch(settle, /sendClaimedManualWhatsApp|executePlatformManualWhatsAppSend|sendText/u);
  // «Проверить» on a send whose lease ran out settles it first, then reads back.
  assert.match(source, /if \(attempt\?\.status === "prepared"\) \{\s*if \(!leaseOver\(attempt\.claimedAt\)\) return Object\.freeze\(\{ status: "unavailable" \}\);\s*await settleExpiredLease\(attempt\.workItemId, actor\.organizationId\);/u);
});

test("a closed chat is told apart from a newer customer message", () => {
  assert.match(source, /return state\.latestInboundMessageId === sourceMessageId \? "closed" : "stale_source";/u);
});

test("reconciliation is send-free and names the exact attempt; neither action revalidates (the browser refreshes once)", () => {
  assert.match(source, /executePlatformManualWhatsAppReconciliation\(/u);
  assert.match(source, /attemptId: parsed\.attemptId/u);
  assert.doesNotMatch(source, /sendText|broadcast|autonomous/iu);
  assert.doesNotMatch(source, /revalidatePath/u);
  const chat = readFileSync(new URL("../src/components/staff/inbox/InboxChat.tsx", import.meta.url), "utf8");
  assert.match(chat, /startTransition\(\(\) => router\.refresh\(\)\)/u);
});

// «Одобрить и отправить» (27.12.2026): черновик агента доставляет это же действие чата, отдельного пути нет.
test("an approved agent draft goes out through this action: the database's request id, one claim, then the draft is marked sent", async () => {
  const sendRequestId = "50000000-0000-5000-8000-000000000001";
  const sendText = "Да, программа есть: расскажу подробнее.\nНапишите класс.";
  const marks = [];
  const log = world({ attempts: [{ workItemId: id(8), status: "queued", attemptId: null, claimedAt: null }] });
  const staffClient = { schema: () => ({ rpc: async (fn) => (fn === "ai_agents_draft_approve_send_v1"
    ? { data: { channel: "whatsapp", status: "sending", authorized: true, conversationId: CLICK.conversationId,
      sourceMessageId: CLICK.sourceMessageId, sendRequestId, sendText, approverMembershipId: id(6) }, error: null }
    : { data: null, error: { code: "XX000", message: fn } }) }) };
  const serviceClient = async () => ({ schema: () => ({ rpc: async (fn, args) => { marks.push({ fn, args }); return { data: { ok: true }, error: null }; } }) });
  const actor = { organizationId: id(1), membershipId: id(6), systemRole: "staff", presentationRole: null, permissionKeys: ["ai.agent.manage", "communication.manual.send"] };

  const decided = await drafts.decideAiAgentDraftImpl({ staffClient, actor }, { draftId: id(7), decision: "approve", requestId: id(4) }, { serviceClient, log: () => {} });

  assert.deepEqual(decided, { ok: true, status: "sent", failureCode: null });
  assert.equal(log.authorize.length, 1);
  assert.deepEqual([log.authorize[0].requestId, log.authorize[0].finalText, log.authorize[0].sourceMessageId, log.authorize[0].reason, log.authorize[0].aiDraftId],
    [sendRequestId, sendText, CLICK.sourceMessageId, "staff_chat_reply", null]);
  assert.equal(log.authorize[0].businessKeySha256, createHash("sha256").update(JSON.stringify(["evo-platform-work-v2", "manual_whatsapp_send",
    id(1), CLICK.conversationId, CLICK.sourceMessageId, "staff-authored", sendRequestId]), "utf8").digest("hex"),
  "the same key bytes the database computed, so the request is a replay and not a second send");
  assert.equal(log.execute.length, 1, "one provider call");
  assert.deepEqual(marks.map(({ fn, args }) => [fn, args.p_status, args.p_sent_by_membership_id, args.p_provider]),
    [["ai_agent_runtime_draft_mark_v1", "sent", id(6), { messageId: id(9) }]]);
});
