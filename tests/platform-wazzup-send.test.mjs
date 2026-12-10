// Staff replies through Wazzup (migration 424): the provider, the shared manual-send orchestrator, the claim and transport
// parsers and the reply-access rule. Fake clients only - nothing here can reach the network or send a message.
// node --conditions=react-server --experimental-strip-types --test tests/platform-wazzup-send.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { parsePlatformWhatsAppTransport } from "../src/lib/platform-whatsapp-transport.ts";
import { claimManualWhatsAppSendItem } from "../src/lib/platform-provider-workflows.ts";
import { executePlatformManualWhatsAppSend } from "../src/lib/server/platform-provider-orchestrator.ts";
import { WazzupApiError } from "../src/lib/server/platform-wazzup-client.ts";
import { PlatformWazzupProviderError, createPlatformWazzupProvider } from "../src/lib/server/platform-wazzup-provider.ts";
import { replyAccessFor } from "../src/lib/v3/whatsapp-chat.ts";

const ORG = "10000000-0000-4000-8000-000000000001";
const CONV = "20000000-0000-4000-8000-000000000001";
const SRC = "30000000-0000-4000-8000-000000000001";
const AUTH = "a0000000-0000-4000-8000-000000000001";
const WORK = "b0000000-0000-4000-8000-000000000001";
const ATTEMPT = "c0000000-0000-4000-8000-000000000001";
const CHANNEL = "77500000-0000-4000-8000-0000000000c1";
const OUT = "d0000000-0000-4000-8000-000000000001";
const NOW = "2026-12-10T09:00:00+00:00";
const SHA = "a".repeat(64);

const claimData = () => ({
  claimed: true, transport: "wazzup", organization_id: ORG, work_item_id: WORK, requested_work_item_id: WORK, attempt_id: ATTEMPT,
  kind: "manual_whatsapp_send", manual_send_authorization_id: AUTH, conversation_id: CONV, source_message_id: SRC,
  wazzup_channel_id: CHANNEL, raw_chat_id: "996555000001", final_text: "Здравствуйте", final_text_sha256: SHA,
  attempt_number: 1, max_attempts: 1, lease_expires_at: NOW, queue_payload_is_pointer_only: true,
});
const authorization = () => ({
  organizationId: ORG, manualSendAuthorizationId: AUTH, communicationConversationId: CONV, sourceMessageId: SRC, aiDraftId: null,
  finalText: "Здравствуйте", finalTextSha256: SHA, authorizedByMembershipId: ORG, state: "manual_send_authorized",
  requestedByMembershipId: ORG, workItemId: WORK, workState: "queued", queueMessageId: "1", businessKeySha256: SHA,
  wahaReadiness: "ready", wahaReadinessEvidenceKind: "provider_observed", wahaReadinessFresh: true, wahaReadinessObservedAt: NOW,
});
const rpcClient = (responder) => {
  const calls = [];
  return { calls, client: { schema: () => ({ rpc: (fn, args) => { calls.push({ fn, args }); return Promise.resolve(responder(fn, args)); } }) } };
};
const finishAnswer = (outcome) => ({ data: {
  organization_id: ORG, work_item_id: WORK, attempt_id: ATTEMPT, kind: "manual_whatsapp_send", state: "succeeded", outcome,
  queue_message_id: "1", active_message_archived: true, automatic_retry_allowed: false,
  communication_message_id: outcome === "succeeded" ? OUT : null, provider_identity_private: true,
}, error: null });

async function run(sendText) {
  const service = rpcClient((fn, args) => (fn === "claim_manual_whatsapp_send_item" ? { data: claimData(), error: null } : finishAnswer(args.p_outcome)));
  const seen = [];
  const result = await executePlatformManualWhatsAppSend(service.client, {
    authorization: authorization(), visibilityTimeoutSeconds: 120, workerRef: "w", claimRequestId: ORG, completionRequestId: ORG,
  }, { resolveWazzupProvider: async () => ({ sendText: async (input) => { seen.push(input); return sendText(input); } }) });
  return { service, seen, result };
}

test("a Wazzup claim is sent once through the Wazzup provider and finished by the Wazzup finish function; the work item id is the crmMessageId", async () => {
  const { service, seen, result } = await run(async () => ({ providerMessageId: "wz-1", providerObservedAt: NOW }));
  assert.deepEqual(seen, [{ channelId: CHANNEL, chatId: "996555000001", text: "Здравствуйте", crmMessageId: WORK }]);
  assert.deepEqual(service.calls.map((call) => call.fn), ["claim_manual_whatsapp_send_item", "finish_manual_wazzup_send_v1"]);
  assert.equal(service.calls[1].args.p_outcome, "succeeded");
  assert.equal(service.calls[1].args.p_provider_message_id, "wz-1");
  assert.equal(result.status, "finished");
});

test("provider failures finish as terminal_error (not sent) or unknown_result (maybe sent), with a fixed code word", async () => {
  const cases = [
    [new PlatformWazzupProviderError("message_rejected", "failed"), "terminal_error", "message_rejected"],
    [new PlatformWazzupProviderError("provider_timeout", "unknown"), "unknown_result", "provider_timeout"],
    [new PlatformWazzupProviderError("configuration_invalid", "failed"), "terminal_error", "configuration_invalid"],
  ];
  for (const [error, outcome, code] of cases) {
    const { service } = await run(async () => { throw error; });
    const finish = service.calls.find((call) => call.fn === "finish_manual_wazzup_send_v1");
    assert.equal(finish.args.p_outcome, outcome);
    assert.equal(finish.args.p_error_code, code);
    assert.equal(finish.args.p_provider_message_id, null);
  }
});

test("a Wazzup claim with a WAHA-shaped key set, an extra key or a missing key is never accepted as a claim", async () => {
  for (const mutate of [(d) => { d.waha_session_name = "crm_primary"; }, (d) => { d.extra = 1; }, (d) => { delete d.wazzup_channel_id; }, (d) => { d.raw_chat_id = ""; }]) {
    const data = claimData();
    mutate(data);
    const service = rpcClient(() => ({ data, error: null }));
    const claim = await claimManualWhatsAppSendItem(service.client, { organizationId: ORG, workItemId: WORK, visibilityTimeoutSeconds: 120, workerRef: "w", requestId: ORG }).then((value) => value, (error) => error);
    assert.ok(claim instanceof Error || claim.claimed === false, "refused");
  }
});

test("the provider maps adapter errors: refused requests are failed, anything that may have been sent is unknown", async () => {
  const provider = (error) => createPlatformWazzupProvider({ sendMessage: async () => { throw error; } }, () => new Date(NOW));
  const input = { channelId: CHANNEL, chatId: "996555000001", text: "t", crmMessageId: WORK };
  const expectations = [
    [new WazzupApiError("unauthorized"), "provider_authentication_failed", "failed"],
    [new WazzupApiError("forbidden"), "provider_forbidden", "failed"],
    [new WazzupApiError("rate_limited"), "provider_rate_limited", "failed"],
    [new WazzupApiError("bad_request", { code: "WRONG_TRANSPORT" }), "message_rejected", "failed"],
    [new WazzupApiError("bad_request", { code: "REPEATED_CRM_MESSAGE_ID" }), "provider_message_ambiguous", "unknown"],
    [new WazzupApiError("server"), "provider_unavailable", "unknown"],
    [new WazzupApiError("timeout"), "provider_timeout", "unknown"],
    [new WazzupApiError("network"), "provider_network_failure", "unknown"],
    [new WazzupApiError("invalid_response"), "provider_malformed_response", "unknown"],
    [new RangeError("bad"), "invalid_request", "failed"],
    [new Error("anything else"), "provider_message_ambiguous", "unknown"],
  ];
  for (const [error, code, disposition] of expectations) {
    const caught = await provider(error).sendText(input).then(() => null, (value) => value);
    assert.ok(caught instanceof PlatformWazzupProviderError);
    assert.deepEqual([caught.code, caught.disposition], [code, disposition]);
  }
  const ok = await createPlatformWazzupProvider({ sendMessage: async () => ({ messageId: "wz-9" }) }, () => new Date(NOW)).sendText(input);
  assert.deepEqual(ok, { providerMessageId: "wz-9", providerObservedAt: new Date(NOW).toISOString() });
});

test("transport read: Wazzup with send on is replyMode wazzup + canReply; the two must agree", () => {
  const read = (overrides) => parsePlatformWhatsAppTransport({
    activeTransport: "wazzup", canReply: false, replyMode: "receive_only", channel: null, lastInboundAt: null, ...overrides,
  });
  assert.equal(read({}).replyMode, "receive_only");
  const on = read({ canReply: true, replyMode: "wazzup" });
  assert.deepEqual([on.canReply, on.replyMode], [true, "wazzup"]);
  assert.equal(read({ canReply: true }), null);
  assert.equal(read({ replyMode: "wazzup" }), null);
  assert.equal(read({ replyMode: "waha" }), null);
  const waha = (overrides) => parsePlatformWhatsAppTransport({ activeTransport: "waha", canReply: true, replyMode: "waha", channel: null, lastInboundAt: null, ...overrides });
  assert.equal(waha({}).replyMode, "waha");
  assert.equal(waha({ replyMode: "wazzup" }), null);
});

test("reply access: with Wazzup send on a Wazzup chat follows the ordinary reasons; old WAHA chats and send off stay read-only", () => {
  const base = { role: "allowed", sessionName: null, receiveOnly: true, wazzupSend: true, open: true, hasClientMessage: true, channelState: "ready" };
  assert.equal(replyAccessFor(base), "allowed");
  assert.equal(replyAccessFor({ ...base, wazzupSend: false }), "receive_only");
  assert.equal(replyAccessFor({ ...base, sessionName: "crm_primary" }), "receive_only");
  assert.equal(replyAccessFor({ ...base, open: false }), "closed");
  assert.equal(replyAccessFor({ ...base, hasClientMessage: false }), "no_client_message");
  assert.equal(replyAccessFor({ ...base, channelState: "attention" }), "attention");
  assert.equal(replyAccessFor({ ...base, role: "no_permission" }), "no_permission");
  assert.equal(replyAccessFor({ ...base, role: "preview" }), "preview");
});
