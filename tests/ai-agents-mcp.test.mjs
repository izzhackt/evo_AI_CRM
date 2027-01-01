import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

import {
  AI_AGENT_TOOLS,
  AI_AGENT_TOOL_ERROR_CODES,
  AI_AGENTS_MCP_PROTOCOL_VERSIONS,
  AI_AGENTS_MCP_SERVER_INFO,
} from "../src/lib/ai-agents/contract.ts";
import {
  AiAgentsMcpCallLimiter,
  AiAgentsMcpFailureLimiter,
  normalizeIpAddress,
  parseBearerToken,
  parseMcpIpPolicy,
  readClientAddress,
} from "../src/lib/server/ai-agents/mcp-auth.ts";
import { AI_AGENT_TOOL_GRANTS } from "../src/content/ai-agents/tool-grants.generated.ts";
import { createKnowledgeQueryEmbedder } from "../src/lib/server/ai-agents/mcp-knowledge-query.ts";
import { createAiAgentsMcpHandler } from "../src/lib/server/ai-agents/mcp-server.ts";
import {
  classifyRpcError,
  deterministicRequestId,
  fitToolOutput,
  validateToolArguments,
} from "../src/lib/server/ai-agents/mcp-tools.ts";

// Everything is synthetic: the organization, the token, the ids. No real key,
// person, number or agent code appears in this file.
const ORG = "77300000-0000-4000-8000-000000000001";
const AGENT_USER = "77300000-0000-4000-8000-0000000000a1";
const CONVERSATION = "77300000-0000-4000-8000-0000000000c1";
const DRAFT = "77300000-0000-4000-8000-0000000000d1";
const SENDER = "77300000-0000-4000-8000-0000000000e1";
const TOKEN = randomBytes(32).toString("base64url");
const OTHER_TOKEN = randomBytes(32).toString("base64url");
const URL_ = "http://localhost/api/mcp/v1";
const SECRET_QUERY = "needle-value-that-must-not-reach-the-log";
const SDK_IP = "160.79.104.10";

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function environment(overrides = {}) {
  return {
    NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
    EVO_PLATFORM_SUPABASE_SECRET_KEY: "sb_secret_mcp_test_key_000000001",
    ...overrides,
  };
}

const PRINCIPAL = {
  organizationId: ORG,
  agentKey: "sales",
  title: "Продажи (Closer)",
  direction: null,
  enabled: true,
  autoSend: false,
};

const CURATOR = { ...PRINCIPAL, agentKey: "curator-cn", title: "Куратор Китай", direction: "CN" };
const DIRECTOR = { ...PRINCIPAL, agentKey: "director", title: "Директор / Аналитик" };

function harness({
  rpc,
  env = environment(),
  principal = PRINCIPAL,
  sendResult = { status: "sent", failureCode: null },
  sendThrows = false,
  mcpOrigin = () => "https://crm.example.test",
  failureLimiter,
  callLimiter,
  toolDeadlineMs,
  now,
  embedQuery,
  embedDeadlineMs,
  scope = () => ({ data: { scoped: false, allowed: true, reason: null }, error: null }),
} = {}) {
  const state = { calls: [], logs: [], dispatches: [], schemas: [], scope };
  const defaultRpc = (name, args) => {
    if (name === "ai_agent_mcp_scope_check_v1") return scope(args);
    if (name === "ai_agent_mcp_auth_v1") return { data: principal, error: null };
    if (name === "ai_agent_mcp_log_v1") return { data: { actionId: 1 }, error: null };
    if (name === "ai_agent_tool_get_my_settings_v1") return { data: { agent_key: "sales", auto_send: false }, error: null };
    return { data: { items: [], next_cursor: null }, error: null };
  };
  const handler = createAiAgentsMcpHandler({
    environment: env,
    log: (entry) => state.logs.push(entry),
    ...(now === undefined ? {} : { now }),
    ...(failureLimiter === undefined ? {} : { failureLimiter }),
    ...(callLimiter === undefined ? {} : { callLimiter }),
    ...(toolDeadlineMs === undefined ? {} : { toolDeadlineMs }),
    ...(embedQuery === undefined ? {} : { embedQuery }),
    ...(embedDeadlineMs === undefined ? {} : { embedDeadlineMs }),
    mcpOrigin,
    sendWhatsAppDraft: async (input) => {
      state.dispatches.push(input);
      if (sendThrows) throw new Error("boom");
      return sendResult;
    },
    createServiceClient: () => ({
      schema(name) {
        state.schemas.push(name);
        return {
          rpc: (functionName, args) => {
            state.calls.push({ functionName, args });
            return Promise.resolve((rpc ?? defaultRpc)(functionName, args, state));
          },
        };
      },
    }),
  });
  // The token check itself, for tests that only care about tool RPCs.
  const toolCalls = () => state.calls.filter((call) => call.functionName.startsWith("ai_agent_tool_"));
  const logCalls = () => state.calls.filter((call) => call.functionName === "ai_agent_mcp_log_v1");
  return { handler, state, toolCalls, logCalls };
}

// An rpc stub that knows the real token hash and answers tools through `tool`.
function rpcWith(tool, { principal = PRINCIPAL } = {}) {
  return (name, args, state) => {
    if (name === "ai_agent_mcp_auth_v1") {
      return { data: args.p_token_sha256 === sha256(TOKEN) ? principal : null, error: null };
    }
    if (name === "ai_agent_mcp_log_v1") return { data: { actionId: 1 }, error: null };
    if (name === "ai_agent_mcp_scope_check_v1") return state.scope(args);
    return tool(name, args, state);
  };
}

function post(body, { token = TOKEN, ip = SDK_IP, headers = {}, contentType = "application/json", raw = false } = {}) {
  const requestHeaders = { "content-type": contentType, ...headers };
  if (token !== null) requestHeaders.authorization = `Bearer ${token}`;
  if (ip !== null) requestHeaders["x-evo-mcp-ip"] = ip;
  return new Request(URL_, {
    method: "POST",
    headers: requestHeaders,
    body: raw ? body : JSON.stringify(body),
  });
}

function rpcRequest(method, params, id = 1) {
  return { jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) };
}

async function call(handler, body, options) {
  const response = await handler(post(body, options));
  const text = await response.text();
  return { response, text, json: text === "" ? null : JSON.parse(text) };
}

async function toolCall(handler, name, args, options) {
  const { json } = await call(handler, rpcRequest("tools/call", { name, arguments: args }), options);
  assert.ok(json.result, `tools/call ${name} must answer with a result: ${JSON.stringify(json)}`);
  return { result: json.result, body: JSON.parse(json.result.content[0].text) };
}

/* ----------------------------------------------------------------- токен и IP */

test("only POST is served: other methods get 405 with Allow, with no database call", async () => {
  const { handler, state } = harness();
  for (const method of ["GET", "PUT", "PATCH", "DELETE"]) {
    const response = await handler(new Request(URL_, { method }));
    assert.equal(response.status, 405, method);
    assert.equal(response.headers.get("allow"), "POST");
  }
  const head = await handler(new Request(URL_, { method: "HEAD" }));
  assert.equal(head.status, 405);
  assert.equal(state.calls.length, 0);
});

test("a missing, malformed or unknown token is 401 and only the unknown one reaches the database", async () => {
  const { handler, state } = harness({ rpc: rpcWith(() => ({ data: null, error: null })) });
  for (const options of [
    { token: null },
    { token: "short" },
    { token: `${TOKEN}x` },
    { token: null, headers: { authorization: "Basic abc" } },
  ]) {
    const { response, json } = await call(handler, rpcRequest("ping"), options);
    assert.equal(response.status, 401);
    assert.deepEqual(json, { error: "invalid_token" });
    assert.match(response.headers.get("www-authenticate"), /^Bearer realm="evo-crm-agents"$/);
  }
  assert.equal(state.calls.length, 0, "malformed tokens never reach the database");

  const unknown = await call(handler, rpcRequest("ping"), { token: OTHER_TOKEN });
  assert.equal(unknown.response.status, 401);
  assert.deepEqual(state.calls.map((entry) => entry.functionName), ["ai_agent_mcp_auth_v1"]);
  assert.equal(state.calls[0].args.p_token_sha256, sha256(OTHER_TOKEN));
});

test("a valid token reaches the database as a SHA-256 hash, never as the token itself", async () => {
  const { handler, state } = harness({ rpc: rpcWith(() => ({ data: {}, error: null })) });
  const { response, json } = await call(handler, rpcRequest("ping"));
  assert.equal(response.status, 200);
  assert.deepEqual(json, { jsonrpc: "2.0", id: 1, result: {} });
  assert.equal(JSON.stringify(state.calls).includes(TOKEN), false);
  assert.deepEqual(state.schemas.every((name) => name === "platform"), true);
});

test("no Supabase configuration is 503 not_configured; a missing migration is 503 with reason schema_missing", async () => {
  const notConfigured = harness({ env: {} });
  const first = await call(notConfigured.handler, rpcRequest("ping"));
  assert.equal(first.response.status, 503);
  assert.deepEqual(first.json, { error: "not_configured" });
  assert.equal(notConfigured.state.logs.at(-1).reason, "not_configured");

  for (const code of ["42883", "PGRST202"]) {
    const missing = harness({ rpc: () => ({ data: null, error: { code, message: "function does not exist" } }) });
    const { response, json } = await call(missing.handler, rpcRequest("ping"));
    assert.equal(response.status, 503);
    assert.deepEqual(json, { error: "not_configured" });
    assert.equal(missing.state.logs.at(-1).reason, "schema_missing");
  }

  const down = harness({ rpc: () => ({ data: null, error: { code: "08006", message: "connection failure" } }) });
  const unavailable = await call(down.handler, rpcRequest("ping"));
  assert.equal(unavailable.response.status, 503);
  assert.deepEqual(unavailable.json, { error: "unavailable" });
});

test("IP policy: the Anthropic range passes, others are 403, the address is judged after the token", async () => {
  const { handler, state } = harness({ rpc: rpcWith(() => ({ data: {}, error: null })) });
  assert.equal((await call(handler, rpcRequest("ping"), { ip: "160.79.111.255" })).response.status, 200);
  assert.equal((await call(handler, rpcRequest("ping"), { ip: "160.79.104.0" })).response.status, 200);
  for (const ip of ["160.79.112.0", "8.8.8.8", "2001:db8::1"]) {
    const { response, json } = await call(handler, rpcRequest("ping"), { ip });
    assert.equal(response.status, 403, ip);
    assert.deepEqual(json, { error: "ip_not_allowed" });
    assert.equal(state.logs.at(-1).reason, "ip_denied");
  }
  // A foreign address with a wrong token is still a 401: the token comes first.
  const wrongToken = await call(handler, rpcRequest("ping"), { ip: "8.8.8.8", token: OTHER_TOKEN });
  assert.equal(wrongToken.response.status, 401);
});

test("IP policy: an undeterminable address is 403 ip_unknown; 'off' disables the check; custom lists work", async () => {
  const noAddress = harness({ rpc: rpcWith(() => ({ data: {}, error: null })) });
  const unknown = await call(noAddress.handler, rpcRequest("ping"), { ip: null });
  assert.equal(unknown.response.status, 403);
  assert.equal(noAddress.state.logs.at(-1).reason, "ip_unknown");

  const off = harness({ env: environment({ EVO_AI_AGENTS_MCP_IP_ALLOWLIST: "off" }), rpc: rpcWith(() => ({ data: {}, error: null })) });
  assert.equal((await call(off.handler, rpcRequest("ping"), { ip: "8.8.8.8" })).response.status, 200);
  assert.equal((await call(off.handler, rpcRequest("ping"), { ip: null })).response.status, 200);

  const custom = harness({
    env: environment({ EVO_AI_AGENTS_MCP_IP_ALLOWLIST: "203.0.113.0/24, 198.51.100.7, 2001:db8::/32" }),
    rpc: rpcWith(() => ({ data: {}, error: null })),
  });
  assert.equal((await call(custom.handler, rpcRequest("ping"), { ip: "203.0.113.200" })).response.status, 200);
  assert.equal((await call(custom.handler, rpcRequest("ping"), { ip: "198.51.100.7" })).response.status, 200);
  assert.equal((await call(custom.handler, rpcRequest("ping"), { ip: "2001:db8:1::5" })).response.status, 200);
  assert.equal((await call(custom.handler, rpcRequest("ping"), { ip: "160.79.104.10" })).response.status, 403);
});

test("client address: the edge header wins, otherwise the LAST X-Forwarded-For element", () => {
  const forwarded = (value, extra = {}) => new Headers({ "x-forwarded-for": value, ...extra });
  assert.equal(readClientAddress(forwarded("1.2.3.4, 160.79.104.9")), "160.79.104.9");
  assert.equal(readClientAddress(forwarded("160.79.104.9, 1.2.3.4")), "1.2.3.4");
  assert.equal(readClientAddress(forwarded("1.2.3.4", { "x-evo-mcp-ip": "160.79.104.9" })), "160.79.104.9");
  assert.equal(readClientAddress(forwarded("1.2.3.4", { "x-evo-mcp-ip": "not-an-ip" })), "1.2.3.4");
  assert.equal(readClientAddress(new Headers()), null);
  assert.equal(readClientAddress(forwarded("::ffff:160.79.104.9")), "160.79.104.9");
  assert.equal(readClientAddress(forwarded("[2001:db8::1]")), "2001:db8::1");
  assert.equal(readClientAddress(forwarded("garbage")), null);
});

test("X-Forwarded-For is honoured end to end when the edge header is absent", async () => {
  const { handler } = harness({ rpc: rpcWith(() => ({ data: {}, error: null })) });
  const allowed = await call(handler, rpcRequest("ping"), { ip: null, headers: { "x-forwarded-for": "9.9.9.9, 160.79.105.1" } });
  assert.equal(allowed.response.status, 200);
  const denied = await call(handler, rpcRequest("ping"), { ip: null, headers: { "x-forwarded-for": "160.79.105.1, 9.9.9.9" } });
  assert.equal(denied.response.status, 403);
});

test("auth helpers: bearer parsing, address normalisation and allow-list parsing", () => {
  assert.equal(parseBearerToken(`Bearer ${TOKEN}`), TOKEN);
  assert.equal(parseBearerToken(`bearer   ${TOKEN}`), TOKEN);
  assert.equal(parseBearerToken(TOKEN), null);
  assert.equal(parseBearerToken(`Bearer ${TOKEN} extra`), null);
  assert.equal(parseBearerToken(null), null);

  assert.equal(normalizeIpAddress("160.79.104.9:443"), "160.79.104.9");
  assert.equal(normalizeIpAddress("FE80::1%eth0"), "fe80::1");
  assert.equal(normalizeIpAddress("999.1.1.1"), null);

  assert.equal(parseMcpIpPolicy(undefined).mode, "list");
  assert.equal(parseMcpIpPolicy("  OFF ").mode, "off");
  const broken = parseMcpIpPolicy("nonsense, 10.0.0.0/99, 1.2.3.4/8/8");
  assert.equal(broken.mode === "list" && broken.entries, 0);
  assert.equal(broken.mode === "list" && broken.allows("10.0.0.1"), false, "an unusable list denies everyone");
  const mixed = parseMcpIpPolicy("nonsense, 192.0.2.0/24");
  assert.equal(mixed.mode === "list" && mixed.allows("192.0.2.9"), true);
});

/* --------------------------------------------------------------- тело запроса */

test("the body must be JSON and within the size limit", async () => {
  const { handler } = harness({ rpc: rpcWith(() => ({ data: {}, error: null })) });
  const wrongType = await handler(post("{}", { contentType: "text/plain", raw: true }));
  assert.equal(wrongType.status, 415);
  const withCharset = await handler(post(JSON.stringify(rpcRequest("ping")), { contentType: "application/json; charset=utf-8", raw: true }));
  assert.equal(withCharset.status, 200);

  const declared = await handler(post("{}", { raw: true, headers: { "content-length": "300000" } }));
  assert.equal(declared.status, 413);
  const streamed = await handler(post(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", pad: "x".repeat(300_000) }), { raw: true }));
  assert.equal(streamed.status, 413);
});

/* ------------------------------------------------------------------ протокол */

test("initialize negotiates the protocol version and describes the server", async () => {
  const { handler } = harness();
  for (const version of AI_AGENTS_MCP_PROTOCOL_VERSIONS) {
    const { json } = await call(handler, rpcRequest("initialize", { protocolVersion: version, capabilities: {}, clientInfo: { name: "t", version: "1" } }));
    assert.equal(json.result.protocolVersion, version);
    assert.deepEqual(json.result.capabilities, { tools: { listChanged: false } });
    assert.deepEqual(json.result.serverInfo, AI_AGENTS_MCP_SERVER_INFO);
    assert.equal(typeof json.result.instructions, "string");
    assert.ok(json.result.instructions.length < 600);
  }
  const unknownVersion = await call(handler, rpcRequest("initialize", { protocolVersion: "1999-01-01" }));
  assert.equal(unknownVersion.json.result.protocolVersion, AI_AGENTS_MCP_PROTOCOL_VERSIONS[0]);
  const noParams = await call(handler, rpcRequest("initialize"));
  assert.equal(noParams.json.result.protocolVersion, AI_AGENTS_MCP_PROTOCOL_VERSIONS[0]);
});

test("tools/list returns only the tools of the agent folder (tools.json), with registry schemas", async () => {
  for (const principal of [PRINCIPAL, DIRECTOR, CURATOR]) {
    const { handler } = harness({ principal });
    const { response, json } = await call(handler, rpcRequest("tools/list"));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");
    assert.equal(response.headers.get("cache-control"), "no-store");
    const tools = json.result.tools;
    const granted = AI_AGENT_TOOLS.filter((tool) => AI_AGENT_TOOL_GRANTS[principal.agentKey].includes(tool.name));
    assert.ok(granted.length > 0 && granted.length < AI_AGENT_TOOLS.length, principal.agentKey);
    assert.deepEqual(tools.map((tool) => tool.name), granted.map((tool) => tool.name), principal.agentKey);
    assert.ok(tools.some((tool) => tool.name === "get_my_settings"), "get_my_settings is always listed");
    for (const [index, tool] of tools.entries()) {
      const registry = granted[index];
      assert.equal(tool.title, registry.title);
      assert.equal(tool.description, registry.description);
      assert.deepEqual(tool.inputSchema, JSON.parse(JSON.stringify(registry.inputSchema)));
    }
  }
});

test("tools/call: a tool outside the agent's set is a forbidden tool error, never reaches the database, and is logged as denied", async () => {
  const cases = [
    [PRINCIPAL, "payments_summary", {}],
    [PRINCIPAL, "get_document_file", { document_version_id: "77300000-0000-4000-8000-0000000000b1" }],
    [DIRECTOR, "send_message", {}],
    [DIRECTOR, "get_conversation", { conversation_id: CONVERSATION }],
    [CURATOR, "sales_report", {}],
  ];
  for (const [principal, tool, args] of cases) {
    const { handler, toolCalls, logCalls } = harness({ principal, rpc: rpcWith(() => ({ data: { items: [] }, error: null }), { principal }) });
    const { result, body } = await toolCall(handler, tool, args);
    assert.equal(result.isError, true, `${principal.agentKey}: ${tool}`);
    assert.equal(body.error_code, "forbidden");
    assert.match(body.message, /не входит в набор этого агента/);
    assert.equal(toolCalls().length, 0, "the database tool function is not called");
    assert.equal(logCalls().length, 1);
    assert.equal(logCalls()[0].args.p_status, "denied");
    assert.equal(logCalls()[0].args.p_error_code, "forbidden");
  }
  // The refusal does not break the session: the next allowed call works, and get_my_settings is always allowed.
  const { handler } = harness({ rpc: rpcWith(() => ({ data: { agent_key: "sales", auto_send: false }, error: null })) });
  assert.equal((await toolCall(handler, "payments_summary", {})).body.error_code, "forbidden");
  assert.equal((await toolCall(handler, "get_my_settings", {})).result.isError, false);
});

test("a disabled agent can still initialize, list tools and ping", async () => {
  const { handler } = harness({ principal: { ...PRINCIPAL, enabled: false } });
  for (const method of ["initialize", "tools/list", "ping"]) {
    const { response, json } = await call(handler, rpcRequest(method));
    assert.equal(response.status, 200, method);
    assert.ok(json.result, method);
  }
});

test("notifications are accepted with 202 and an empty body, and nothing is executed", async () => {
  const { handler, toolCalls } = harness();
  const initialized = await call(handler, { jsonrpc: "2.0", method: "notifications/initialized" });
  assert.equal(initialized.response.status, 202);
  assert.equal(initialized.text, "");
  const other = await call(handler, { jsonrpc: "2.0", method: "notifications/whatever", params: {} });
  assert.equal(other.response.status, 202);
  // A tools/call without an id is a notification: it must never run a write.
  const silentCall = await call(handler, { jsonrpc: "2.0", method: "tools/call", params: { name: "get_my_settings", arguments: {} } });
  assert.equal(silentCall.response.status, 202);
  assert.equal(toolCalls().length, 0);
});

test("a batch answers every request in order, skips notifications, and is 202 when only notifications", async () => {
  const { handler } = harness({ rpc: rpcWith(() => ({ data: { agent_key: "sales" }, error: null })) });
  const mixed = await call(handler, [
    rpcRequest("ping", undefined, "a"),
    { jsonrpc: "2.0", method: "notifications/initialized" },
    rpcRequest("tools/call", { name: "get_my_settings", arguments: {} }, 7),
    rpcRequest("nope", undefined, 9),
  ]);
  assert.equal(mixed.response.status, 200);
  assert.deepEqual(mixed.json.map((entry) => entry.id), ["a", 7, 9]);
  assert.deepEqual(mixed.json[0].result, {});
  assert.equal(mixed.json[2].error.code, -32601);

  const silent = await call(handler, [{ jsonrpc: "2.0", method: "notifications/initialized" }]);
  assert.equal(silent.response.status, 202);

  const empty = await call(handler, []);
  assert.equal(empty.json.error.code, -32600);
  const oversized = await call(handler, Array.from({ length: 21 }, (_, index) => rpcRequest("ping", undefined, index)));
  assert.equal(oversized.json.error.code, -32600);
});

test("protocol errors are JSON-RPC errors with HTTP 200", async () => {
  const { handler } = harness();
  const broken = await call(handler, "{not json", { raw: true });
  assert.equal(broken.response.status, 200);
  assert.deepEqual(broken.json, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });

  const shape = await call(handler, { id: 5, method: "ping" });
  assert.equal(shape.json.error.code, -32600);
  const badId = await call(handler, { jsonrpc: "2.0", id: { nested: true }, method: "ping" });
  assert.equal(badId.json.error.code, -32600);
  const scalar = await call(handler, "5", { raw: true });
  assert.equal(scalar.json.error.code, -32600);

  for (const method of ["resources/list", "prompts/list", "completion/complete", "logging/setLevel", "tools/unknown"]) {
    const { response, json } = await call(handler, rpcRequest(method));
    assert.equal(response.status, 200);
    assert.equal(json.error.code, -32601, method);
    assert.equal(json.id, 1);
  }

  const noParams = await call(handler, rpcRequest("tools/call"));
  assert.equal(noParams.json.error.code, -32602);
  const unknownTool = await call(handler, rpcRequest("tools/call", { name: "delete_everything", arguments: {} }));
  assert.equal(unknownTool.json.error.code, -32602);
  const numericName = await call(handler, rpcRequest("tools/call", { name: 5 }));
  assert.equal(numericName.json.error.code, -32602);
});

/* ------------------------------------------------------------------- валидатор */

function schemaOf(name) {
  return AI_AGENT_TOOLS.find((tool) => tool.name === name).inputSchema;
}

test("argument validator: unknown keys, bounds, enums, types, patterns and required fields", () => {
  const leads = schemaOf("list_leads");
  assert.deepEqual(validateToolArguments(leads, {}).value, { state: "open", limit: 20 }, "defaults are filled");
  assert.deepEqual(validateToolArguments(leads, undefined).value, { state: "open", limit: 20 });
  assert.deepEqual(validateToolArguments(leads, { limit: 5, stage: null }).value, { limit: 5, state: "open" }, "null for an optional field means absent");

  const issues = (schema, value) => {
    const result = validateToolArguments(schema, value);
    assert.equal(result.ok, false, JSON.stringify(value));
    return result.issues;
  };
  assert.deepEqual(issues(leads, { surprise: 1 }), [{ path: "surprise", problem: "unknown_property" }]);
  assert.deepEqual(issues(leads, { limit: 101 }), [{ path: "limit", problem: "maximum" }]);
  assert.deepEqual(issues(leads, { limit: 0 }), [{ path: "limit", problem: "minimum" }]);
  assert.deepEqual(issues(leads, { limit: 2.5 }), [{ path: "limit", problem: "type_integer" }]);
  assert.deepEqual(issues(leads, { limit: "5" }), [{ path: "limit", problem: "type_integer" }]);
  assert.deepEqual(issues(leads, { state: "weird" }), [{ path: "state", problem: "enum" }]);
  assert.deepEqual(issues(leads, { created_from: "yesterday" }), [{ path: "created_from", problem: "pattern" }]);
  assert.deepEqual(issues(leads, { owner_id: "not-a-uuid" }), [{ path: "owner_id", problem: "pattern" }]);
  assert.deepEqual(issues(leads, "text"), [{ path: "", problem: "type_object" }]);
  assert.deepEqual(issues(leads, [1]), [{ path: "", problem: "type_object" }]);

  const lead = schemaOf("get_lead");
  assert.deepEqual(issues(lead, {}), [{ path: "lead_id", problem: "required" }]);
  assert.deepEqual(issues(lead, { lead_id: null }), [{ path: "lead_id", problem: "type_string" }]);

  const search = schemaOf("search_clients");
  assert.deepEqual(issues(search, { query: "a" }), [{ path: "query", problem: "min_length" }]);
  assert.deepEqual(issues(search, { query: "ok".repeat(41) }), [{ path: "query", problem: "max_length" }]);
  assert.deepEqual(issues(search, { query: "ab\u0000cd" }), [{ path: "query", problem: "invalid_char" }]);

  const getCase = schemaOf("get_case");
  const caseId = "77300000-0000-4000-8000-0000000000f1";
  assert.equal(validateToolArguments(getCase, { case_id: caseId, include: ["documents", "tasks"] }).ok, true);
  assert.deepEqual(issues(getCase, { case_id: caseId, include: ["documents", "secrets"] }), [{ path: "include.1", problem: "enum" }]);
  assert.deepEqual(issues(getCase, { case_id: caseId, include: [] }), [{ path: "include", problem: "min_items" }]);
  assert.deepEqual(issues(getCase, { case_id: caseId, include: "documents" }), [{ path: "include", problem: "type_array" }]);

  const digest = schemaOf("post_digest");
  assert.equal(validateToolArguments(digest, { kind: "weekly", title: "t", body_md: "b", metrics: { kpis: [{ label: "x", value: 1 }] } }).ok, true);
  assert.deepEqual(issues(digest, { kind: "weekly", title: "t", body_md: "b", metrics: "no" }), [{ path: "metrics", problem: "type_object" }]);
  assert.deepEqual(issues(digest, { kind: "weekly", title: "t", body_md: "b", metrics: { deep: "a\u0000b" } }), [{ path: "metrics", problem: "invalid_content" }]);

  // Code points are counted, not UTF-16 units: 2 emoji fit a 2-character limit.
  assert.equal(validateToolArguments(search, { query: "😀😀" }).ok, true);
});

test("the validator never echoes values into its issues", () => {
  const result = validateToolArguments(schemaOf("search_clients"), { query: SECRET_QUERY.repeat(10), extra: SECRET_QUERY });
  assert.equal(result.ok, false);
  assert.equal(JSON.stringify(result.issues).includes(SECRET_QUERY), false);
});

test("a polluting __proto__ key does not change the prototype of the validated arguments", () => {
  const payload = JSON.parse('{"__proto__": {"polluted": true}}');
  const result = validateToolArguments(schemaOf("get_my_settings"), payload);
  assert.equal(result.ok, false);
  assert.equal({}.polluted, undefined);
});

/* ---------------------------------------------------------------- tools/call */

test("tools/call: success returns the database value as JSON text and logs the action", async () => {
  const data = { items: [{ client_id: AGENT_USER, name: "Тест Клиент" }], next_cursor: null };
  const { handler, toolCalls, logCalls } = harness({ rpc: rpcWith(() => ({ data, error: null })) });
  const { result, body } = await toolCall(handler, "search_clients", { query: SECRET_QUERY });
  assert.equal(result.isError, false);
  assert.equal(result.content.length, 1);
  assert.equal(result.content[0].type, "text");
  assert.deepEqual(body, data);

  assert.equal(toolCalls().length, 1);
  assert.equal(toolCalls()[0].functionName, "ai_agent_tool_search_clients_v1");
  assert.deepEqual(toolCalls()[0].args, {
    p_organization_id: ORG,
    p_agent_key: "sales",
    p_args: { query: SECRET_QUERY, limit: 20 },
  });
  assert.equal(logCalls().length, 1);
  const logged = logCalls()[0].args;
  assert.equal(logged.p_tool, "search_clients");
  assert.equal(logged.p_status, "ok");
  assert.equal(logged.p_error_code, null);
  assert.equal(logged.p_agent_key, "sales");
  assert.equal(Number.isInteger(logged.p_duration_ms), true);
});

test("get_company_facts: the registry entry, the defaults, the database function and the bounds of its arguments", async () => {
  const tool = AI_AGENT_TOOLS.find((candidate) => candidate.name === "get_company_facts");
  assert.equal(tool.kind, "read");
  assert.equal(tool.audit, "none");
  assert.equal(tool.rpc, "ai_agent_tool_get_company_facts_v1");
  const schema = schemaOf("get_company_facts");
  // Everything is optional; the defaults are the ones the database function applies.
  assert.deepEqual(validateToolArguments(schema, {}).value, { limit: 20 });
  assert.deepEqual(validateToolArguments(schema, { topic_prefix: "calendar.cn.", audience: "client", limit: 50 }).value, { topic_prefix: "calendar.cn.", audience: "client", limit: 50 });
  const issues = (value) => validateToolArguments(schema, value).issues;
  assert.deepEqual(issues({ limit: 51 }), [{ path: "limit", problem: "maximum" }]);
  assert.deepEqual(issues({ limit: 0 }), [{ path: "limit", problem: "minimum" }]);
  assert.deepEqual(issues({ audience: "everyone" }), [{ path: "audience", problem: "enum" }]);
  assert.deepEqual(issues({ topic_prefix: "Course!" }), [{ path: "topic_prefix", problem: "pattern" }]);
  assert.deepEqual(issues({ topic_prefix: "a".repeat(81) }), [{ path: "topic_prefix", problem: "max_length" }]);
  assert.deepEqual(issues({ query: "x" }), [{ path: "query", problem: "unknown_property" }]);

  const data = { facts: [{ fact_id: AGENT_USER, topic: "course.sat.group", statement: { ru: "Тест" }, audience: "client", source: "owner", verified_at: "2026-10-23", valid_until: "2026-12-31" }], today: "2026-11-28", truncated: false };
  const { handler, toolCalls, logCalls } = harness({ rpc: rpcWith(() => ({ data, error: null })) });
  const { result, body } = await toolCall(handler, "get_company_facts", { topic_prefix: "course." });
  assert.equal(result.isError, false);
  assert.deepEqual(body, data);
  assert.equal(toolCalls()[0].functionName, "ai_agent_tool_get_company_facts_v1");
  assert.deepEqual(toolCalls()[0].args.p_args, { topic_prefix: "course.", limit: 20 });
  assert.equal(logCalls()[0].args.p_tool, "get_company_facts");
  assert.equal(logCalls()[0].args.p_status, "ok");
});

test("get_company_facts: a disabled agent gets agent_disabled from the database function", async () => {
  const { handler } = harness({ rpc: rpcWith(() => ({ data: null, error: { code: "55000", message: "agent_disabled" } })) });
  const { result, body } = await toolCall(handler, "get_company_facts", {});
  assert.equal(result.isError, true);
  assert.equal(body.error_code, "agent_disabled");
});

test("tools/call: invalid arguments never reach the tool and list fields without values", async () => {
  const { handler, toolCalls, logCalls } = harness();
  const { result, body } = await toolCall(handler, "search_clients", { query: SECRET_QUERY, limit: 1000, rogue: SECRET_QUERY });
  assert.equal(result.isError, true);
  assert.equal(body.error_code, "invalid_arguments");
  assert.deepEqual(
    body.fields.map((field) => field.path).sort(),
    ["limit", "rogue"],
  );
  assert.equal(JSON.stringify(body).includes(SECRET_QUERY), false);
  assert.equal(toolCalls().length, 0);
  // The log row keeps the keys but no values from invalid input.
  assert.deepEqual(logCalls()[0].args.p_args, { query: null, limit: null, rogue: null });
  assert.equal(logCalls()[0].args.p_error_code, "invalid_arguments");
  assert.equal(logCalls()[0].args.p_status, "error");
});

test("tools/call: Postgres and PostgREST errors map to tool error codes (contract table B.4)", async () => {
  const cases = [
    [{ code: "55000", message: "agent_disabled" }, "agent_disabled"],
    [{ code: "55000", message: "whatsapp_unavailable" }, "whatsapp_unavailable"],
    [{ code: "55000", message: "conversation_moved_on" }, "conversation_moved_on"],
    [{ code: "55000", message: "no_inbound_message" }, "no_inbound_message"],
    [{ code: "P0002", message: "target_not_found" }, "target_not_found"],
    [{ code: "22023", message: "invalid_arguments" }, "invalid_arguments"],
    [{ code: "22023", message: "something odd" }, "invalid_arguments"],
    [{ code: "42501", message: "forbidden" }, "forbidden"],
    [{ code: "42501", message: "permission denied for table x" }, "forbidden"],
    [{ code: "P0002", message: "no data found" }, "not_found"],
    [{ code: "55000", message: "ai_agent_responsible_missing" }, "conflict"],
    [{ code: "54000", message: "limit" }, "rate_limited"],
    [{ code: "54001", message: "big" }, "too_large"],
    [{ code: "40001", message: "serialization" }, "unavailable"],
    [{ code: "40P01", message: "deadlock" }, "unavailable"],
    [{ code: "", message: "TypeError: fetch failed" }, "unavailable"],
    [{ code: "PGRST000", message: "no connection" }, "unavailable"],
    [{ code: "57014", message: "canceling statement due to statement timeout" }, "unavailable"],
    [{ code: "XX000", message: "relation \"secret_table\" is broken" }, "internal_error"],
    // Migration 320: the student of the case has not allowed the AI helpers (SQLSTATE 42501, the message is the code).
    [{ code: "42501", message: "ai_consent_missing" }, "ai_consent_missing"],
  ];
  for (const [error, expected] of cases) {
    const { handler } = harness({ rpc: rpcWith(() => ({ data: null, error })) });
    const { result, body } = await toolCall(handler, "list_staff", {});
    assert.equal(result.isError, true, JSON.stringify(error));
    assert.equal(body.error_code, expected, JSON.stringify(error));
    assert.ok(AI_AGENT_TOOL_ERROR_CODES.includes(body.error_code));
    assert.equal(typeof body.message, "string");
    assert.equal(JSON.stringify(body).includes("secret_table"), false, "internal details are not leaked");
  }
  assert.deepEqual(classifyRpcError({ code: "55000", message: "ai_agent_responsible_missing" }), {
    code: "conflict",
    detail: "ai_agent_responsible_missing",
  });
  assert.equal(classifyRpcError(null).code, "unavailable");
});

test("tools/call: a status line is 'denied' for forbidden and 'error' for the rest", async () => {
  const forbidden = harness({ rpc: rpcWith(() => ({ data: null, error: { code: "42501", message: "forbidden" } })) });
  await toolCall(forbidden.handler, "list_staff", {});
  assert.equal(forbidden.logCalls()[0].args.p_status, "denied");
  const broken = harness({ rpc: rpcWith(() => ({ data: null, error: { code: "XX000", message: "x" } })) });
  await toolCall(broken.handler, "list_staff", {});
  assert.equal(broken.logCalls()[0].args.p_status, "error");
  assert.equal(broken.logCalls()[0].args.p_error_code, "internal_error");
});

test("tools/call: a refusal for a missing student consent (320) is its own code, 'denied' in the log, and never carries data", async () => {
  // The three reads that return correspondence or a document file are the tools the database guards.
  for (const tool of ["get_case_chat", "get_conversation", "get_document_file"]) {
    const target = "77300000-0000-4000-8000-0000000000f1";
    const args = tool === "get_case_chat" ? { case_id: target }
      : tool === "get_conversation" ? { conversation_id: CONVERSATION } : { document_version_id: target };
    const { handler, logCalls } = harness({
      principal: CURATOR,
      rpc: rpcWith(() => ({ data: null, error: { code: "42501", message: "ai_consent_missing" } }), { principal: CURATOR }),
    });
    const { result, body } = await toolCall(handler, tool, args);
    assert.equal(result.isError, true, tool);
    assert.equal(body.error_code, "ai_consent_missing", tool);
    assert.equal(body.message, "Студент не дал согласия на ИИ-помощников: его документы и переписку агент не читает.", tool);
    assert.equal(body.reason_code, undefined, "the code is the message: no duplicate reason");
    assert.equal(logCalls()[0].args.p_status, "denied", tool);
    assert.equal(logCalls()[0].args.p_error_code, "ai_consent_missing", tool);
    // No link is built for a refused document: the answer is the error and nothing else.
    assert.equal(JSON.stringify(body).includes("http"), false, tool);
  }
  // An app that does not know the code yet (the migration is shipped first) still reads it as a refusal with a safe reason.
  assert.deepEqual(classifyRpcError({ code: "42501", message: "some_other_denial" }), { code: "forbidden", detail: "some_other_denial" });
});

test("tools/call: a hung or throwing database call becomes 'unavailable'", async () => {
  const hung = harness({ rpc: rpcWith(() => new Promise(() => undefined)), toolDeadlineMs: 25 });
  const { body } = await toolCall(hung.handler, "list_staff", {});
  assert.equal(body.error_code, "unavailable");

  const throwing = harness({ rpc: rpcWith(() => { throw new Error("network down"); }) });
  const second = await toolCall(throwing.handler, "list_staff", {});
  assert.equal(second.body.error_code, "unavailable");
});

test("tools/call: a null result from the database is an internal error", async () => {
  const { handler } = harness({ rpc: rpcWith(() => ({ data: null, error: null })) });
  const { body } = await toolCall(handler, "list_staff", {});
  assert.equal(body.error_code, "internal_error");
});

test("tools/call: a disabled agent gets agent_disabled except for get_my_settings", async () => {
  const principal = { ...PRINCIPAL, enabled: false };
  const { handler, toolCalls, logCalls } = harness({ principal, rpc: rpcWith(() => ({ data: { agent_key: "sales", enabled: false }, error: null }), { principal }) });
  const refused = await toolCall(handler, "search_clients", { query: "ab" });
  assert.equal(refused.result.isError, true);
  assert.equal(refused.body.error_code, "agent_disabled");
  assert.equal(toolCalls().length, 0, "the tool function is not called for a disabled agent");
  assert.equal(logCalls().at(-1).args.p_status, "denied");

  const settings = await toolCall(handler, "get_my_settings", {});
  assert.equal(settings.result.isError, false);
  assert.equal(toolCalls()[0].functionName, "ai_agent_tool_get_my_settings_v1");
});

test("tools/call: a big answer is cut at the longest root array, never mid-string, and the cursor is dropped", async () => {
  const items = Array.from({ length: 100 }, (_, index) => ({ id: index, note: "я".repeat(2_000) }));
  const { handler } = harness({ rpc: rpcWith(() => ({ data: { items, next_cursor: "abc", total: 100 }, error: null })) });
  const { result, body } = await toolCall(handler, "list_leads", {});
  assert.equal(result.isError, false);
  assert.ok(result.content[0].text.length <= 80_000);
  assert.equal(body.truncated, true);
  assert.ok(body.items.length > 0 && body.items.length < 100);
  assert.equal(body.returned_items, body.items.length);
  assert.equal(body.dropped_items, 100 - body.items.length);
  assert.equal(body.next_cursor, null, "a cursor past dropped rows would skip them");
  assert.equal(body.total, 100);
  assert.equal(typeof body.hint, "string");
  assert.deepEqual(body.items, items.slice(0, body.items.length));
});

test("fitToolOutput: small values pass through; root arrays are wrapped; hopeless ones are refused", () => {
  const small = { items: [1, 2], next_cursor: "x" };
  assert.deepEqual(fitToolOutput(small, 1000), { text: JSON.stringify(small), truncated: false });

  const wrapped = fitToolOutput(Array.from({ length: 50 }, (_, index) => ({ index, text: "x".repeat(100) })), 1500);
  assert.ok(wrapped !== null && wrapped.truncated);
  assert.ok(wrapped.text.length <= 1500);
  assert.ok(Array.isArray(JSON.parse(wrapped.text).items));

  assert.equal(fitToolOutput({ blob: "z".repeat(5000) }, 1000), null, "no array to cut");
  assert.equal(fitToolOutput({ items: [{ a: "z".repeat(5000) }] }, 100), null, "even an empty list does not fit");
  assert.equal(fitToolOutput("z".repeat(5000), 1000), null);
});

test("tools/call: an answer that cannot be shortened is a too_large error", async () => {
  const { handler } = harness({ rpc: rpcWith(() => ({ data: { description: "z".repeat(90_000) }, error: null })) });
  const { result, body } = await toolCall(handler, "get_lead", { lead_id: AGENT_USER });
  assert.equal(result.isError, true);
  assert.equal(body.error_code, "too_large");
});

test("tools/call: the action log failing does not change the answer", async () => {
  const { handler, state } = harness({
    rpc: (name) => {
      if (name === "ai_agent_mcp_auth_v1") return { data: PRINCIPAL, error: null };
      if (name === "ai_agent_mcp_log_v1") return { data: null, error: { code: "XX000", message: "log is down" } };
      if (name === "ai_agent_mcp_scope_check_v1") return { data: { scoped: false, allowed: true, reason: null }, error: null };
      return { data: { items: [] }, error: null };
    },
  });
  const { result, body } = await toolCall(handler, "list_staff", {});
  assert.equal(result.isError, false);
  assert.deepEqual(body, { items: [] });
  assert.ok(state.logs.some((entry) => entry.reason === "action_log_failed" && entry.tool === "list_staff"));
});

test("tools/call: the authority code reaches the tool but never the action log", async () => {
  const code = "authority-code-value";
  const { handler, toolCalls, logCalls } = harness({
    rpc: rpcWith(() => ({ data: { status: "draft_created", mode: "draft", draft_id: DRAFT }, error: null })),
  });
  await toolCall(handler, "send_message", { channel: "whatsapp", conversation_id: CONVERSATION, text: "Здравствуйте", authority_code: code });
  assert.equal(toolCalls()[0].args.p_args.authority_code, code);
  assert.equal(JSON.stringify(logCalls()[0].args).includes(code), false);
  assert.equal(logCalls()[0].args.p_args.authority_code, "<redacted>");
});

/* ------------------------------------------------------------------- досье (382) */

const DOSSIER_CASE = "77300000-0000-4000-8000-0000000000f2";

test("dossier tools: the registry lists them first, read + audited, with one required id each", () => {
  assert.deepEqual(AI_AGENT_TOOLS.slice(0, 2).map((tool) => tool.name), ["get_lead_dossier", "get_case_dossier"]);
  for (const tool of AI_AGENT_TOOLS.slice(0, 2)) {
    assert.equal(tool.kind, "read");
    assert.equal(tool.audit, "read");
    assert.equal(tool.rpc, `ai_agent_tool_${tool.name}_v1`);
    assert.match(tool.description, /^Start here: one call returns the whole /u, tool.name);
    assert.match(tool.description, /Начните отсюда/u, tool.name);
  }
  assert.deepEqual(schemaOf("get_lead_dossier").required, ["lead_id"]);
  assert.deepEqual(schemaOf("get_case_dossier").required, ["case_id"]);
  assert.equal(schemaOf("get_case_dossier").additionalProperties, false);
});

test("get_case_dossier: the app fills the timeline step from the keys of the database answer, and nothing else changes", async () => {
  const dossier = {
    case: { case_id: DOSSIER_CASE, student_name: "Тест" },
    process_stage: { label: "Этап процесса", word: "подача заявок в университеты" },
    board_column: { label: "Колонка доски", word: "Готовы к подаче" },
    timeline_step: null,
    stage_mismatch: false,
    keys: { operational_stage: "applications", pipeline_stage: "ready_to_submit", country_code: "MY" },
    money: { catalog: { note: "не долг клиента" } },
  };
  const { handler, toolCalls } = harness({ principal: CURATOR, rpc: rpcWith(() => ({ data: dossier, error: null }), { principal: CURATOR }) });
  const { result, body } = await toolCall(handler, "get_case_dossier", { case_id: DOSSIER_CASE });
  assert.equal(result.isError, false);
  assert.equal(toolCalls()[0].functionName, "ai_agent_tool_get_case_dossier_v1");
  assert.deepEqual(toolCalls()[0].args.p_args, { case_id: DOSSIER_CASE });
  assert.equal(body.timeline_step.text, "3 из 7, Малайзия");
  assert.equal(body.timeline_step.position, 3);
  assert.equal(body.timeline_step.of, 7);
  assert.equal(body.timeline_step.finished, false);
  assert.equal(body.process_stage.word, "подача заявок в университеты");
  assert.equal(body.board_column.word, "Готовы к подаче");
  assert.deepEqual(body.money, dossier.money);
  assert.equal("timeline_step_note" in body, false);

  // A country outside the six: null with a reason, never a guess.
  const other = { ...dossier, keys: { ...dossier.keys, country_code: null } };
  const second = harness({ principal: CURATOR, rpc: rpcWith(() => ({ data: other, error: null }), { principal: CURATOR }) });
  const answer = await toolCall(second.handler, "get_case_dossier", { case_id: DOSSIER_CASE });
  assert.equal(answer.body.timeline_step, null);
  assert.match(answer.body.timeline_step_note, /не из шести/u);
});

test("get_lead_dossier passes the answer through untouched; the lead tool has no timeline", async () => {
  const dossier = { lead: { lead_id: AGENT_USER, sales_stage: "Квалифицирован" }, keys: { country_code: "MY", operational_stage: "applications" }, truncated: false };
  const { handler } = harness({ rpc: rpcWith(() => ({ data: dossier, error: null })) });
  const { body } = await toolCall(handler, "get_lead_dossier", { lead_id: AGENT_USER });
  assert.deepEqual(body, dossier);
});

test("get_case_dossier: a database answer at the ceiling plus the step still fits the 12 000 characters the contract promises", async () => {
  const filler = "я".repeat(11_500 - 900);
  const dossier = {
    case: { case_id: DOSSIER_CASE, note: filler },
    timeline_step: null,
    keys: { operational_stage: "visa_and_predeparture", pipeline_stage: "visa", country_code: "CN" },
  };
  assert.ok(JSON.stringify(dossier).length < 11_500);
  const { handler } = harness({ principal: CURATOR, rpc: rpcWith(() => ({ data: dossier, error: null }), { principal: CURATOR }) });
  const { result, body } = await toolCall(handler, "get_case_dossier", { case_id: DOSSIER_CASE });
  assert.ok(result.content[0].text.length <= 12_000, `${result.content[0].text.length}`);
  assert.equal(body.timeline_step.country, "Китай");
});

test("the dossier tools validate their arguments before any database call", async () => {
  const { handler, toolCalls } = harness({ principal: DIRECTOR, rpc: rpcWith(() => ({ data: {}, error: null }), { principal: DIRECTOR }) });
  const missing = await toolCall(handler, "get_case_dossier", {});
  assert.equal(missing.body.error_code, "invalid_arguments");
  const extra = await toolCall(handler, "get_lead_dossier", { lead_id: AGENT_USER, include: ["notes"] });
  assert.equal(extra.body.error_code, "invalid_arguments");
  const bad = await toolCall(handler, "get_lead_dossier", { lead_id: "nope" });
  assert.equal(bad.body.error_code, "invalid_arguments");
  assert.equal(toolCalls().length, 0);
});

/* --------------------------------------------------------------- send_message */

const SEND_ARGS = { channel: "whatsapp", conversation_id: CONVERSATION, text: "Здравствуйте, это EVO." };
const NEEDS_DISPATCH = { status: "needs_dispatch", mode: "direct", draft_id: DRAFT, sender_membership_id: SENDER };

test("send_message: draft_created and sent from the database pass through untouched", async () => {
  for (const data of [
    { status: "draft_created", mode: "draft", draft_id: DRAFT, hint: "Ждёт одобрения сотрудника в CRM" },
    { status: "sent", mode: "direct", draft_id: DRAFT, message_id: "m-1" },
  ]) {
    const { handler, state } = harness({ rpc: rpcWith(() => ({ data, error: null })) });
    const { result, body } = await toolCall(handler, "send_message", SEND_ARGS);
    assert.equal(result.isError, false);
    assert.deepEqual(body, data);
    assert.equal(state.dispatches.length, 0);
  }
});

test("send_message: needs_dispatch → WhatsApp send → sent", async () => {
  const { handler, state, logCalls } = harness({ rpc: rpcWith(() => ({ data: NEEDS_DISPATCH, error: null })), sendResult: { status: "sent", failureCode: null } });
  const { result, body } = await toolCall(handler, "send_message", SEND_ARGS);
  assert.equal(result.isError, false);
  assert.deepEqual(body, { status: "sent", mode: "direct", draft_id: DRAFT });
  assert.equal(state.dispatches.length, 1);
  assert.deepEqual(
    { ...state.dispatches[0], requestId: "<id>" },
    { organizationId: ORG, draftId: DRAFT, senderMembershipId: SENDER, requestId: "<id>" },
  );
  assert.match(state.dispatches[0].requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(state.dispatches[0].requestId, deterministicRequestId(`${ORG}:${DRAFT}`));
  assert.equal(logCalls()[0].args.p_status, "ok", "the action is logged after orchestration");

  // A repeated tool call dispatches with the same request id (the database replays).
  await toolCall(handler, "send_message", SEND_ARGS);
  assert.equal(state.dispatches[1].requestId, state.dispatches[0].requestId);
});

test("send_message: an unknown send outcome is queued_unknown and not an error", async () => {
  const { handler } = harness({ rpc: rpcWith(() => ({ data: NEEDS_DISPATCH, error: null })), sendResult: { status: "unknown", failureCode: "unknown_result" } });
  const { result, body } = await toolCall(handler, "send_message", SEND_ARGS);
  assert.equal(result.isError, false);
  assert.equal(body.status, "queued_unknown");
  assert.equal(body.draft_id, DRAFT);
  assert.equal(body.hint, "Итог отправки неизвестен — сотрудник проверит чат");
});

test("send_message: whatsapp_unavailable, rate_limited, staff_active and receive_only (Wazzup) leave a draft for staff", async () => {
  for (const failureCode of ["whatsapp_unavailable", "rate_limited", "staff_active", "receive_only"]) {
    const { handler } = harness({ rpc: rpcWith(() => ({ data: NEEDS_DISPATCH, error: null })), sendResult: { status: "failed", failureCode } });
    const { result, body } = await toolCall(handler, "send_message", SEND_ARGS);
    assert.equal(result.isError, false, failureCode);
    assert.equal(body.status, "draft_created");
    assert.equal(body.mode, "draft");
    assert.equal(body.draft_id, DRAFT);
    assert.equal(body.failure_code, failureCode);
    assert.equal(typeof body.hint, "string");
  }
});

test("send_message: moved_on and closed become tool errors with that code; anything else is unavailable", async () => {
  for (const [failureCode, expected] of [
    ["conversation_moved_on", "conversation_moved_on"],
    ["conversation_closed", "conversation_closed"],
    ["provider_error", "unavailable"],
    ["unavailable", "unavailable"],
    ["unknown_result", "unavailable"],
  ]) {
    const { handler, logCalls } = harness({ rpc: rpcWith(() => ({ data: NEEDS_DISPATCH, error: null })), sendResult: { status: "failed", failureCode } });
    const { result, body } = await toolCall(handler, "send_message", SEND_ARGS);
    assert.equal(result.isError, true, failureCode);
    assert.equal(body.error_code, expected, failureCode);
    assert.equal(logCalls()[0].args.p_status, "error");
  }
  const throwing = harness({ rpc: rpcWith(() => ({ data: NEEDS_DISPATCH, error: null })), sendThrows: true });
  const { body } = await toolCall(throwing.handler, "send_message", SEND_ARGS);
  assert.equal(body.error_code, "unavailable");

  const malformed = harness({ rpc: rpcWith(() => ({ data: { status: "needs_dispatch", draft_id: "x" }, error: null })) });
  assert.equal((await toolCall(malformed.handler, "send_message", SEND_ARGS)).body.error_code, "internal_error");
});

/* --------------------------------------------------------- get_document_file */

test("get_document_file: builds a one-time link on the MCP origin and returns no file bytes", async () => {
  const fileToken = randomBytes(32).toString("base64url");
  const data = { token: fileToken, file_name: "scan.pdf", mime_type: "application/pdf", byte_size: 12345, expires_in_seconds: 600 };
  const { handler, toolCalls } = harness({ principal: CURATOR, rpc: rpcWith(() => ({ data, error: null }), { principal: CURATOR }) });
  const versionId = "77300000-0000-4000-8000-0000000000b1";
  const { result, body } = await toolCall(handler, "get_document_file", { document_version_id: versionId });
  assert.equal(result.isError, false);
  const url = `https://crm.example.test/api/mcp/v1/files/${fileToken}`;
  assert.equal(body.url, url);
  assert.equal(body.file_name, "scan.pdf");
  assert.equal(body.mime_type, "application/pdf");
  assert.equal(body.byte_size, 12345);
  assert.equal(body.expires_in_seconds, 600);
  assert.equal(body.how, `curl -sS -o file '${url}' в песочнице, затем читайте файл`);
  assert.equal("token" in body, false);
  assert.deepEqual(toolCalls()[0].args.p_args, { document_version_id: versionId });
});

test("get_document_file: a malformed token is an internal error and an unusable origin is 'unavailable'", async () => {
  const bad = harness({ principal: CURATOR, rpc: rpcWith(() => ({ data: { token: "short" }, error: null }), { principal: CURATOR }) });
  const versionId = "77300000-0000-4000-8000-0000000000b1";
  assert.equal((await toolCall(bad.handler, "get_document_file", { document_version_id: versionId })).body.error_code, "internal_error");

  const fileToken = randomBytes(32).toString("base64url");
  const noOrigin = harness({
    principal: CURATOR,
    rpc: rpcWith(() => ({ data: { token: fileToken, file_name: "a.pdf", mime_type: "application/pdf", byte_size: 1 }, error: null }), { principal: CURATOR }),
    mcpOrigin: () => { throw new Error("ai_agents_mcp_url_invalid"); },
  });
  assert.equal((await toolCall(noOrigin.handler, "get_document_file", { document_version_id: versionId })).body.error_code, "unavailable");
});

/* ------------------------------------------------------------- ограничители */

test("failed requests from one address are limited to 20 a minute, then 429 with no database call", async () => {
  let clock = 1_000_000;
  const failureLimiter = new AiAgentsMcpFailureLimiter({ now: () => clock });
  const { handler, state } = harness({ failureLimiter, now: () => clock, rpc: rpcWith(() => ({ data: {}, error: null })) });
  const statuses = [];
  for (let attempt = 0; attempt < 22; attempt += 1) {
    const response = await handler(post(rpcRequest("ping"), { token: OTHER_TOKEN, ip: "198.51.100.9" }));
    statuses.push(response.status);
  }
  assert.deepEqual(new Set(statuses.slice(0, 20)), new Set([401]));
  assert.deepEqual(statuses.slice(20), [429, 429]);
  const lookupCount = () => state.calls.filter((entry) => entry.functionName === "ai_agent_mcp_auth_v1").length;
  assert.equal(lookupCount(), 21, "the 21st failure is what blocks the address");

  const limited = await handler(post(rpcRequest("ping"), { token: OTHER_TOKEN, ip: "198.51.100.9" }));
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "60");
  assert.equal(lookupCount(), 21, "a blocked address with a never-valid token does not touch the database");

  clock += 61_000;
  assert.equal((await handler(post(rpcRequest("ping"), { token: OTHER_TOKEN, ip: "198.51.100.9" }))).status, 401, "the block lasts a minute");
});

test("a token that was valid keeps working from an address that is blocked by other people's failures", async () => {
  let clock = 1_000_000;
  const failureLimiter = new AiAgentsMcpFailureLimiter({ now: () => clock });
  const { handler } = harness({ failureLimiter, now: () => clock, rpc: rpcWith(() => ({ data: {}, error: null })) });
  assert.equal((await handler(post(rpcRequest("ping"), { ip: SDK_IP }))).status, 200);
  for (let attempt = 0; attempt < 25; attempt += 1) {
    await handler(post(rpcRequest("ping"), { token: OTHER_TOKEN, ip: SDK_IP }));
  }
  assert.equal(failureLimiter.isBlocked(SDK_IP), true);
  assert.equal((await handler(post(rpcRequest("ping"), { token: OTHER_TOKEN, ip: SDK_IP }))).status, 429);
  assert.equal((await handler(post(rpcRequest("ping"), { ip: SDK_IP }))).status, 200, "the real agent is not shut out");
});

test("a foreign IP with a valid token counts as a failure for the limiter", async () => {
  const failureLimiter = new AiAgentsMcpFailureLimiter({ limit: 2 });
  const { handler } = harness({ failureLimiter, rpc: rpcWith(() => ({ data: {}, error: null })) });
  const statuses = [];
  for (let attempt = 0; attempt < 4; attempt += 1) {
    statuses.push((await handler(post(rpcRequest("ping"), { ip: "198.51.100.77" }))).status);
  }
  assert.deepEqual(statuses, [403, 403, 429, 429]);
});

test("tools/call is limited per agent; the refused call is not written to the action log", async () => {
  const callLimiter = new AiAgentsMcpCallLimiter({ limit: 3 });
  const { handler, logCalls } = harness({ callLimiter, rpc: rpcWith(() => ({ data: { items: [] }, error: null })) });
  const outcomes = [];
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { result, body } = await toolCall(handler, "list_staff", {});
    outcomes.push(result.isError ? body.error_code : "ok");
  }
  assert.deepEqual(outcomes, ["ok", "ok", "ok", "rate_limited", "rate_limited"]);
  assert.equal(logCalls().length, 3);

  let clock = 0;
  const windowed = new AiAgentsMcpCallLimiter({ limit: 1, windowMs: 1000, now: () => clock });
  assert.equal(windowed.take("a"), true);
  assert.equal(windowed.take("a"), false);
  assert.equal(windowed.take("b"), true, "agents are counted separately");
  clock = 1001;
  assert.equal(windowed.take("a"), true, "the window rolls over");
});

/* ------------------------------------------------------------------- журнал */

test("the application log has counters only: no token, arguments, address or tool data", async () => {
  const { handler, state } = harness({
    rpc: rpcWith(() => ({ data: { items: [{ name: "Секретное Имя" }], next_cursor: null }, error: null })),
  });
  await call(handler, rpcRequest("initialize", { protocolVersion: "2025-06-18" }));
  await toolCall(handler, "search_clients", { query: SECRET_QUERY });
  await toolCall(handler, "search_clients", { query: SECRET_QUERY, rogue: 1 });
  await call(handler, rpcRequest("ping"), { token: OTHER_TOKEN, ip: "198.51.100.5" });
  await call(handler, rpcRequest("ping"), { ip: "8.8.8.8" });
  await handler(new Request(URL_, { method: "GET" }));

  assert.ok(state.logs.length >= 6);
  const serialized = JSON.stringify(state.logs);
  for (const secret of [TOKEN, OTHER_TOKEN, SECRET_QUERY, "Секретное Имя", "198.51.100.5", "8.8.8.8", SDK_IP, ORG]) {
    assert.equal(serialized.includes(secret), false, `the log must not contain ${secret.slice(0, 12)}…`);
  }
  for (const entry of state.logs) {
    assert.equal(entry.event, "ai_agents_mcp");
    assert.equal(typeof entry.status, "number");
    assert.equal(typeof entry.reason, "string");
    assert.equal(typeof entry.duration_ms, "number");
  }
  const toolEntry = state.logs.find((entry) => entry.method === "tools/call" && entry.reason === "ok");
  assert.equal(toolEntry.tool, "search_clients");
  assert.equal(toolEntry.agent, "sales");
  const failed = state.logs.find((entry) => entry.reason === "tool_error");
  assert.equal(failed.error_code, "invalid_arguments");
});

test("a throwing logger or an unexpected failure never breaks the answer", async () => {
  const handler = createAiAgentsMcpHandler({
    environment: environment(),
    log: () => { throw new Error("log sink down"); },
    createServiceClient: () => ({
      schema: () => ({ rpc: (name) => Promise.resolve(name === "ai_agent_mcp_auth_v1" ? { data: PRINCIPAL, error: null } : { data: {}, error: null }) }),
    }),
  });
  const response = await handler(post(rpcRequest("ping")));
  assert.equal(response.status, 200);

  const exploding = createAiAgentsMcpHandler({
    environment: environment(),
    log: () => undefined,
    createServiceClient: () => { throw new Error("client factory exploded"); },
  });
  const failed = await exploding(post(rpcRequest("ping")));
  assert.equal(failed.status, 500);
  assert.equal((await failed.json()).error.code, -32603);
});

/* ------------------------------------------------------------------- edge */

test("the edge Caddyfile overwrites X-Evo-Mcp-Ip for the CRM host and keeps the MCP path public", () => {
  const caddyfile = readFileSync(new URL("../deploy/edge/Caddyfile.evo-edge", import.meta.url), "utf8");
  const block = caddyfile.slice(caddyfile.indexOf("crm.evoadmissions.com, app.evoadmissions.com {"));
  const crmBlock = block.slice(0, block.indexOf("\n}\n") + 3);
  assert.match(crmBlock, /reverse_proxy evo-crm-app:3000 \{\s*header_up X-Evo-Mcp-Ip \{remote_host\}\s*\}/u);
  assert.equal(/api\/mcp/u.test(caddyfile), false, "the MCP path must not be listed as private (404)");
});

/* ------------------------------------------- аудит 24.10.2026, пункт 4: версии протокола */

test("версии протокола: 2025-11-25 — новейшая, остальные прежние; initialize на неизвестную версию отвечает новейшей", async () => {
  assert.deepEqual([...AI_AGENTS_MCP_PROTOCOL_VERSIONS], ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]);
  const { handler } = harness();
  const newest = await call(handler, rpcRequest("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "t", version: "1" } }));
  assert.equal(newest.json.result.protocolVersion, "2025-11-25");
  const unknown = await call(handler, rpcRequest("initialize", { protocolVersion: "2026-07-28" }));
  assert.equal(unknown.json.result.protocolVersion, "2025-11-25", "2026-07-28 не поддерживается: клиент получает нашу новейшую версию");
});

test("MCP-Protocol-Version: известная версия или отсутствие заголовка — запрос обслуживается", async () => {
  const { handler } = harness({ rpc: rpcWith(() => ({ data: {}, error: null })) });
  for (const version of AI_AGENTS_MCP_PROTOCOL_VERSIONS) {
    const { response, json } = await call(handler, rpcRequest("tools/list"), { headers: { "mcp-protocol-version": version } });
    assert.equal(response.status, 200, version);
    assert.equal(json.result.tools.length, AI_AGENT_TOOL_GRANTS.sales.length);
  }
  const absent = await call(handler, rpcRequest("tools/list"));
  assert.equal(absent.response.status, 200, "без заголовка — совместимость со старыми клиентами");
  const padded = await call(handler, rpcRequest("ping"), { headers: { "mcp-protocol-version": " 2025-11-25 " } });
  assert.equal(padded.response.status, 200);
});

test("MCP-Protocol-Version: неизвестная версия — HTTP 400 с ошибкой JSON-RPC без id, работа не начинается", async () => {
  const { handler, state, toolCalls } = harness({ rpc: rpcWith(() => ({ data: { items: [], next_cursor: null }, error: null })) });
  for (const bad of ["2099-01-01", "2026-07-28", "latest", "", "2025-11-25; evil"]) {
    const { response, json } = await call(handler, rpcRequest("tools/call", { name: "search_clients", arguments: { query: "ab" } }), { headers: { "mcp-protocol-version": bad } });
    assert.equal(response.status, 400, JSON.stringify(bad));
    assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");
    assert.equal(json.jsonrpc, "2.0");
    assert.equal(json.id, null);
    assert.equal(json.error.code, -32600);
    assert.match(json.error.message, /MCP-Protocol-Version/u);
    assert.deepEqual(json.error.data.supported, ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]);
  }
  assert.equal(toolCalls().length, 0, "инструмент не вызывался");
  assert.equal(state.calls.some((entry) => entry.functionName === "ai_agent_mcp_log_v1"), false, "журнал действий агента не пишется");
  assert.equal(state.logs.at(-1).reason, "unsupported_protocol_version");
  assert.equal(JSON.stringify(state.logs).includes("evil"), false, "значение заголовка в журнал не попадает");
});

test("MCP-Protocol-Version: initialize заголовок не проверяет (версия ещё не согласована); уведомление и пакет проверяются", async () => {
  const { handler } = harness({ rpc: rpcWith(() => ({ data: {}, error: null })) });
  const init = await call(handler, rpcRequest("initialize", { protocolVersion: "2025-11-25" }), { headers: { "mcp-protocol-version": "2099-01-01" } });
  assert.equal(init.response.status, 200, "зонд хранилища Claude (initialize) работает при любом заголовке");
  assert.equal(init.json.result.protocolVersion, "2025-11-25");

  const notification = await call(handler, { jsonrpc: "2.0", method: "notifications/initialized" }, { headers: { "mcp-protocol-version": "2099-01-01" } });
  assert.equal(notification.response.status, 400);
  const accepted = await call(handler, { jsonrpc: "2.0", method: "notifications/initialized" }, { headers: { "mcp-protocol-version": "2025-11-25" } });
  assert.equal(accepted.response.status, 202);

  const batch = await call(handler, [rpcRequest("ping", undefined, 1), rpcRequest("ping", undefined, 2)], { headers: { "mcp-protocol-version": "2099-01-01" } });
  assert.equal(batch.response.status, 400);
});

test("MCP-Protocol-Version: зонд server/discover (2026-07-28) получает -32601, а не 400 — клиент Anthropic переходит на initialize", async () => {
  const { handler } = harness({ rpc: rpcWith(() => ({ data: {}, error: null })) });
  for (const headers of [{ "mcp-protocol-version": "2026-07-28" }, {}]) {
    const { response, json } = await call(handler, rpcRequest("server/discover"), { headers });
    assert.equal(response.status, 200, JSON.stringify(headers));
    assert.equal(json.error.code, -32601);
  }
});

test("MCP-Protocol-Version: порядок отказов — токен, затем тело, затем версия; Origin не проверяется", async () => {
  const { handler } = harness({ rpc: rpcWith(() => ({ data: {}, error: null })) });
  const noToken = await call(handler, rpcRequest("ping"), { token: OTHER_TOKEN, headers: { "mcp-protocol-version": "2099-01-01" } });
  assert.equal(noToken.response.status, 401, "неверный токен — раньше версии");
  const wrongType = await handler(post("{}", { contentType: "text/plain", raw: true, headers: { "mcp-protocol-version": "2099-01-01" } }));
  assert.equal(wrongType.status, 415);
  const origin = await call(handler, rpcRequest("ping"), { headers: { origin: "https://evil.example.test", "mcp-protocol-version": "2025-11-25" } });
  assert.equal(origin.response.status, 200, "проверку Origin сознательно не вводим (решение владельца)");
});

/* ------------------------------------------------- search_knowledge: вектор вопроса */

const EMBEDDING_KEY = `gemini-test-${randomBytes(12).toString("hex")}`;
const unitVector = () => Array.from({ length: 1536 }, (_unused, index) => (index === 0 ? 1 : 0));
const knowledgeRpc = rpcWith(() => ({ data: { results: [] }, error: null }));

test("search_knowledge: без ключа эмбеддингов вектор не считается и в базу не передаётся", async () => {
  const { handler, toolCalls } = harness({ rpc: knowledgeRpc });
  const { result } = await toolCall(handler, "search_knowledge", { query: "dormitory fee" });
  assert.equal(result.isError, false);
  assert.equal(toolCalls().length, 1);
  assert.equal("p_query_embedding" in toolCalls()[0].args, false);
  assert.deepEqual(toolCalls()[0].args.p_args.query, "dormitory fee");
});

test("search_knowledge: с ключом вектор вопроса уходит в базу строкой на 1536 чисел; другие инструменты вектор не получают", async () => {
  const asked = [];
  const { handler, toolCalls } = harness({
    rpc: knowledgeRpc,
    embedQuery: async (text) => { asked.push(text); return unitVector(); },
  });
  const { result } = await toolCall(handler, "search_knowledge", { query: "Жатакана канча турат?" });
  assert.equal(result.isError, false);
  assert.deepEqual(asked, ["Жатакана канча турат?"]);
  const sent = toolCalls()[0].args.p_query_embedding;
  assert.equal(typeof sent, "string");
  assert.match(sent, /^\[1(,0){1535}\]$/u);
  assert.equal(toolCalls()[0].args.p_args.query, "Жатакана канча турат?", "аргументы инструмента не меняются");

  await toolCall(handler, "search_catalog", { query: "hangzhou" });
  assert.equal(asked.length, 1, "эмбеддинг считается только для search_knowledge");
  assert.equal("p_query_embedding" in toolCalls()[1].args, false);
});

test("search_knowledge: ошибка, таймаут и вектор не той длины — тихо без вектора, ответ инструмента не меняется", async () => {
  for (const [label, embedQuery] of [
    ["ошибка", async () => { throw new Error(`provider said ${EMBEDDING_KEY}`); }],
    ["пустой ответ", async () => null],
    ["не та длина", async () => [1, 2, 3]],
    ["не число", async () => Array.from({ length: 1536 }, () => Number.NaN)],
    ["завис", () => new Promise(() => undefined)],
  ]) {
    const { handler, toolCalls, state } = harness({ rpc: knowledgeRpc, embedQuery, embedDeadlineMs: 20 });
    const started = Date.now();
    const { result, body } = await toolCall(handler, "search_knowledge", { query: "dormitory fee" });
    assert.equal(result.isError, false, label);
    assert.deepEqual(body, { results: [] }, label);
    assert.equal("p_query_embedding" in toolCalls()[0].args, false, label);
    assert.ok(Date.now() - started < 2_000, `${label}: не ждёт дольше срока`);
    const text = JSON.stringify(state.logs);
    assert.ok(!text.includes(EMBEDDING_KEY), `${label}: ключ и текст ошибки не попадают в журнал`);
    assert.ok(!text.includes("dormitory fee"), `${label}: текст вопроса не попадает в журнал`);
    assert.ok(state.logs.some((entry) => entry.reason === "query_embedding_unavailable"), `${label}: в журнале только причина`);
  }
});

test("createKnowledgeQueryEmbedder: нет ключа — null; с ключом один запрос тем же клиентом, моделью и размерностью, без повторов", async () => {
  assert.equal(createKnowledgeQueryEmbedder({}), null);
  assert.equal(createKnowledgeQueryEmbedder({ EVO_PLATFORM_GEMINI_API_KEY: "   " }), null);

  const calls = [];
  const embed = createKnowledgeQueryEmbedder({ EVO_PLATFORM_GEMINI_API_KEY: EMBEDDING_KEY }, async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ embeddings: [{ values: unitVector() }] }), { status: 200 });
  });
  const vector = await embed("How much is the dormitory?");
  assert.equal(vector.length, 1536);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:batchEmbedContents");
  assert.equal(calls[0].init.headers["x-goog-api-key"], EMBEDDING_KEY);
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.requests.length, 1);
  assert.equal(body.requests[0].model, "models/gemini-embedding-2");
  assert.equal(body.requests[0].outputDimensionality, 1536);
  assert.equal(body.requests[0].content.parts[0].text, "task: search result | query: How much is the dormitory?");

  const failing = createKnowledgeQueryEmbedder({ EVO_PLATFORM_GEMINI_API_KEY: EMBEDDING_KEY }, async () => {
    calls.push("again");
    return new Response("{}", { status: 429 });
  });
  await assert.rejects(failing("x y z"));
  assert.equal(calls.filter((call) => call === "again").length, 1, "429 не повторяется: поиск не ждёт провайдера");
});

test("search_knowledge: описание инструмента называет русский, simple, вектор и языки", () => {
  const description = AI_AGENT_TOOLS.find((tool) => tool.name === "search_knowledge").description;
  assert.match(description, /full text ru \+ simple/u);
  assert.match(description, /vector/u);
  assert.match(description, /ru\/ky\/en/u);
});

test("search_knowledge: база не знает аргумента вектора (PGRST202 / 42883) — один повтор без вектора; другие ошибки не повторяются", async () => {
  for (const code of ["PGRST202", "42883"]) {
    const { handler, toolCalls } = harness({
      embedQuery: async () => unitVector(),
      rpc: rpcWith((_name, args) => ("p_query_embedding" in args
        ? { data: null, error: { code, message: "Could not find the function" } }
        : { data: { results: [{ document_title: "ok" }] }, error: null })),
    });
    const { result, body } = await toolCall(handler, "search_knowledge", { query: "dormitory fee" });
    assert.equal(result.isError, false, code);
    assert.equal(body.results[0].document_title, "ok", code);
    assert.equal(toolCalls().length, 2, code);
    assert.equal("p_query_embedding" in toolCalls()[0].args, true, code);
    assert.equal("p_query_embedding" in toolCalls()[1].args, false, code);
  }
  const other = harness({
    embedQuery: async () => unitVector(),
    rpc: rpcWith(() => ({ data: null, error: { code: "XX000", message: "boom" } })),
  });
  const { result } = await toolCall(other.handler, "search_knowledge", { query: "dormitory fee" });
  assert.equal(result.isError, true);
  assert.equal(other.toolCalls().length, 1, "прочие ошибки без повтора");
  const noVector = harness({ rpc: rpcWith(() => ({ data: null, error: { code: "PGRST202", message: "x" } })) });
  await toolCall(noVector.handler, "search_knowledge", { query: "dormitory fee" });
  assert.equal(noVector.toolCalls().length, 1, "без вектора повтора нет");
});

/* ------------------------------------------ 420: запуск по событию не выходит за своё событие */

const OTHER_CONVERSATION = "77300000-0000-4000-8000-0000000000c2";
const CASE_A = "77300000-0000-4000-8000-0000000000a2";
const CASE_B = "77300000-0000-4000-8000-0000000000b2";
const VERSION_A = "77300000-0000-4000-8000-0000000000f1";
const VERSION_B = "77300000-0000-4000-8000-0000000000f2";

// Модель правила базы (миграция 420 и очередь событий) для проверки проводки: у агента открыт запуск по событию из чата CONVERSATION
// (дело CASE_A, документ VERSION_A) — всё остальное чужое, списки и поиск закрыты; запуск сотрудника или без события не
// ограничен. Настоящее правило считает база (supabase/tests/platform_ai_agent_event_queue.sql); здесь проверяется, что
// сервер спрашивает её перед каждым инструментом и честно исполняет ответ.
const EVENT_LISTINGS = new Set(["list_conversations", "list_leads", "search_clients", "students_overview"]);
function eventScope(open) {
  return (args) => {
    if (!open) return { data: { scoped: false, allowed: true, reason: null }, error: null };
    const a = args.p_args;
    const foreign =
      EVENT_LISTINGS.has(args.p_tool) ||
      (a.conversation_id !== undefined && a.conversation_id !== CONVERSATION) ||
      (a.case_id !== undefined && a.case_id !== CASE_A) ||
      (a.document_version_id !== undefined && a.document_version_id !== VERSION_A);
    return { data: { scoped: true, allowed: !foreign, reason: foreign ? "conversation" : null }, error: null };
  };
}

// What the database tools would answer if the call got through.
function eventTools(name) {
  if (name === "ai_agent_tool_get_document_file_v1") return { data: { token: randomBytes(32).toString("base64url"), file_name: "a.pdf" }, error: null };
  if (name === "ai_agent_tool_send_message_v1") return { data: NEEDS_DISPATCH, error: null };
  return { data: { items: [], next_cursor: null }, error: null };
}

const FOREIGN_CALLS = [
  ["send_message", { channel: "whatsapp", conversation_id: OTHER_CONVERSATION, text: "Здравствуйте, это EVO." }],
  ["send_message", { channel: "portal", case_id: CASE_B, text: "Здравствуйте, это EVO." }],
  ["list_conversations", { filter: "all" }],
  ["get_conversation", { conversation_id: OTHER_CONVERSATION }],
  ["get_case_chat", { case_id: CASE_B }],
  ["get_document_file", { document_version_id: VERSION_B }],
];

test("event run: another chat, another case, another student's file and the list of all chats are refused before the database tool runs", async () => {
  const { handler, state, toolCalls, logCalls } = harness({
    rpc: rpcWith(eventTools, { principal: CURATOR }), principal: CURATOR,
    scope: eventScope(true),
  });
  for (const [name, args] of FOREIGN_CALLS) {
    const { result, body } = await toolCall(handler, name, args);
    assert.equal(result.isError, true, name);
    assert.equal(body.error_code, "forbidden", name);
    assert.match(body.message, /событ/u, `${name}: the refusal explains the event boundary`);
  }
  assert.equal(toolCalls().length, 0, "no database tool ran");
  assert.equal(state.dispatches.length, 0, "nothing was sent to WhatsApp");
  assert.deepEqual(
    logCalls().map((entry) => entry.args.p_status),
    FOREIGN_CALLS.map(() => "denied"),
    "every refusal is a denied row in the action log",
  );
  const asked = state.calls.filter((entry) => entry.functionName === "ai_agent_mcp_scope_check_v1");
  assert.equal(asked.length, FOREIGN_CALLS.length);
  assert.deepEqual(asked[0].args, {
    p_organization_id: ORG,
    p_agent_key: "curator-cn",
    p_tool: "send_message",
    p_args: FOREIGN_CALLS[0][1],
  });
});

test("event run: its own chat, case and file still work; staff runs and calls without an event are not limited", async () => {
  const own = harness({ rpc: rpcWith(eventTools, { principal: CURATOR }), principal: CURATOR, scope: eventScope(true) });
  const sent = await toolCall(own.handler, "send_message", SEND_ARGS);
  assert.equal(sent.result.isError, false);
  assert.equal(own.state.dispatches.length, 1, "the reply to the event chat goes out");
  const chat = await toolCall(own.handler, "get_conversation", { conversation_id: CONVERSATION });
  assert.equal(chat.result.isError, false);

  // No open event run (a staff «Поручить», the schedule): the database says unscoped, behaviour is as before.
  const staff = harness({ rpc: rpcWith(eventTools, { principal: CURATOR }), principal: CURATOR, scope: eventScope(false) });
  for (const [name, args] of FOREIGN_CALLS) {
    const { result } = await toolCall(staff.handler, name, args);
    assert.equal(result.isError, false, `${name} is allowed for a staff run`);
  }
});

test("event run: every tool asks the database first — references stay open, search across the base is refused", async () => {
  const { handler, state, toolCalls } = harness({
    rpc: rpcWith(() => ({ data: { items: [], next_cursor: null }, error: null })), scope: eventScope(true),
  });
  for (const [name, args] of [["search_catalog", { query: "ab" }], ["get_my_settings", {}], ["search_knowledge", { query: "dormitory fee" }]]) {
    const { result } = await toolCall(handler, name, args);
    assert.equal(result.isError, false, name);
  }
  const refused = await toolCall(handler, "search_clients", { query: "ab" });
  assert.equal(refused.body.error_code, "forbidden");
  assert.match(refused.body.message, /списки и поиск по базе закрыты/u);
  assert.equal(toolCalls().filter((call) => call.functionName === "ai_agent_tool_search_clients_v1").length, 0);
  assert.equal(state.calls.filter((entry) => entry.functionName === "ai_agent_mcp_scope_check_v1").length, 4);
});

test("auto mode switched off: the open auto run cannot write, even with a tool that names no case", async () => {
  const stopped = () => ({ data: { allowed: false, reason: "autopilot_off" }, error: null });
  const { handler, state, toolCalls } = harness({ rpc: rpcWith(eventTools, { principal: CURATOR }), principal: CURATOR, scope: stopped });
  const { result, body } = await toolCall(handler, "notify_staff", { role: "Куратор", title: "A", body: "B" });
  assert.equal(result.isError, true);
  assert.equal(body.error_code, "forbidden");
  assert.match(body.message, /Авторежим выключен/u);
  assert.equal(toolCalls().length, 0, "no database tool ran");
  assert.equal(state.calls.filter((entry) => entry.functionName === "ai_agent_mcp_scope_check_v1").length, 1);
});

test("listing cases, tasks, clients or payments asks the database about the open run first", async () => {
  const refused = () => ({ data: { scoped: true, allowed: false, reason: "listing" }, error: null });
  const { handler, state, toolCalls } = harness({ rpc: rpcWith(eventTools, { principal: CURATOR }), principal: CURATOR, scope: refused });
  const calls = [["list_student_cases", {}], ["list_tasks", {}], ["search_clients", { query: "ab" }], ["payments_summary", {}]];
  for (const [name, args] of calls) {
    const { result, body } = await toolCall(handler, name, args);
    assert.equal(result.isError, true, name);
    assert.equal(body.error_code, "forbidden", name);
  }
  assert.equal(toolCalls().length, 0, "no database tool ran");
  assert.deepEqual(state.calls.filter((entry) => entry.functionName === "ai_agent_mcp_scope_check_v1").map((entry) => entry.args.p_tool),
    calls.map(([name]) => name));
});

test("event run: a scope check that fails or answers nonsense closes the tool instead of opening it", async () => {
  for (const scope of [
    () => ({ data: null, error: { code: "PGRST202", message: "no function" } }),
    () => ({ data: { scoped: true }, error: null }),
    () => ({ data: "yes", error: null }),
    () => { throw new Error("boom"); },
  ]) {
    const { handler, toolCalls, state } = harness({ rpc: rpcWith(eventTools, { principal: CURATOR }), principal: CURATOR, scope });
    const { result, body } = await toolCall(handler, "send_message", SEND_ARGS);
    assert.equal(result.isError, true);
    assert.equal(body.error_code, "unavailable");
    assert.equal(toolCalls().length, 0);
    assert.equal(state.dispatches.length, 0);
  }
});

/* ------------------------------------------------------- отчёты ОП «Директора» */

const registerId = (n) => `77300000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** Выдуманная строка отчёта продаж в форме `sales_register_row_v4`, как её отдаёт инструмент: личные поля пустые. */
const registerRow = (n, fields) => ({
  id: registerId(n), version: 1, report_month: "2026-09-01", signing_date: "2026-09-05", applicant_name: "—", phone: "",
  country: "China", university: "", program: "", direction: "Бакалавриат", intake: "", contract_number: "",
  manager_label: "Менеджер Альфа", status_raw: "", owner_membership_id: null, service_cost_raw: "", service_cost_minor: "200000",
  service_cost_currency: "USD", paid_raw: "", paid_minor: "100000", paid_currency: "USD", needs_review: false, notes: "",
  archived: false, source_kind: "manual", lead_id: null, client_id: null, source_key: null, source_sha256: null,
  source_sheet: null, source_row: null, updated_at: "2026-09-05T10:00:00Z", paid_contract: null, review_reasons: [],
  import_flags: [], manager_key: "менеджер альфа", withdrawal: null, parent_name: "", parent_phone: "", paid_date: null,
  receipt_note: "", extra_payments: [], receipts: [], ...fields,
});
const salesRows = [
  registerRow(1, {}),
  // Оплата сомами по долларовому договору: 43 750 KGS при курсе 87,5 — это 500 USD.
  registerRow(2, { service_cost_minor: "100000", paid_minor: "4375000", paid_currency: "KGS", country: "Malaysia" }),
  registerRow(3, {
    report_month: "2026-10-01", signing_date: "2026-10-02", service_cost_minor: "300000", service_cost_currency: "EUR",
    paid_minor: "100000", paid_currency: "EUR", manager_key: "менеджер бета", manager_label: "Менеджер  Бета ", country: "Italy",
  }),
  registerRow(4, {
    report_month: "2026-10-01", signing_date: "2026-10-09", manager_key: "менеджер бета", manager_label: "Менеджер Бета",
    withdrawal: { kind: "partial", at: "2026-10-20T10:00:00Z", by: "", note: null },
  }),
  registerRow(5, {
    report_month: "2026-10-01", signing_date: "2026-10-12", service_cost_minor: null, service_cost_currency: null,
    paid_minor: null, paid_currency: null, manager_key: "менеджер бета", manager_label: "Менеджер Бета",
  }),
];
const salesSource = (overrides = {}) => ({
  from_month: "2026-09", to_month: "2026-10", group_by: "manager", rows: salesRows, undated: 2,
  rates: [{ currency: "USD", kgs_per_unit: "87.5", updated_at: "2026-09-01T10:00:00Z" }],
  managers: { "менеджер альфа": "Альфа" }, targets: [{ month: "2026-09", manager_label: null, target: 10 }],
  received: [{ month: "2026-09", currency: "USD", amount: "1100.00", students: 1 }], ...overrides,
});

async function salesReportCall(data) {
  const { handler, toolCalls } = harness({ principal: DIRECTOR, rpc: rpcWith(() => ({ data, error: null }), { principal: DIRECTOR }) });
  const answer = await toolCall(handler, "sales_report", { from_month: "2026-09", to_month: "2026-10", group_by: "manager" });
  return { ...answer, toolCalls };
}

test("sales_report: суммы, долг по курсу, отказы, план и менеджеры — как на странице «Отчёт продаж», без строк", async () => {
  const { result, body } = await salesReportCall(salesSource());
  assert.equal(result.isError, false);
  assert.equal(body.rows, undefined, "строки продаж агенту не отдаются");
  assert.deepEqual(
    [body.sales, body.refused, body.undated_records, body.paid_converted_by_evo_rate],
    [4, 1, 2, 1],
  );
  assert.deepEqual(body.cost, { EUR: "3000.00", USD: "3000.00" });
  assert.deepEqual(body.paid, { EUR: "1000.00", USD: "1500.00" });
  assert.deepEqual(body.debt, { EUR: "2000.00", USD: "1500.00" });
  assert.deepEqual(body.debt_unknown, { no_cost: 1, paid_unknown: 0, no_rate: 0 });
  assert.deepEqual(body.evo_rates, { USD: 87.5 });
  assert.deepEqual(body.received, [{ month: "2026-09", currency: "USD", amount: "1100.00", students: 1 }]);
  assert.deepEqual(body.plan, [{ month: "2026-09", sales: 2, plan: 10 }, { month: "2026-10", sales: 2, plan: null }]);
  assert.deepEqual(body.groups.map((group) => [group.label, group.sales, group.refused]), [["Альфа", 2, 0], ["Менеджер Бета", 2, 1]]);
  assert.deepEqual(body.groups[1].debt, { EUR: "2000.00" });

  const byMonth = await salesReportCall(salesSource({ group_by: "month" }));
  assert.deepEqual(byMonth.body.groups.map((group) => [group.label, group.sales]), [["2026-09", 2], ["2026-10", 2]]);
  const byCountry = await salesReportCall(salesSource({ group_by: "country" }));
  assert.deepEqual(byCountry.body.groups.map((group) => group.label), ["Китай", "Италия", "Малайзия"]);
});

test("sales_report: сводка экрана по менеджерам — факт, поступления в сомах и по валютам; без курса сомы не выдумываются", async () => {
  const { body } = await salesReportCall(salesSource());
  // Несколько месяцев: с планом экран не сравнивает.
  assert.deepEqual(body.summary_table.total, { plan: null, fact: 4, rest: null, received_kgs: null });
  assert.deepEqual(body.summary_table.managers, [
    { manager: "Альфа", plan: null, fact: 2, rest: null, received_kgs: "131250.00" },
    { manager: "Менеджер Бета", plan: null, fact: 2, rest: null, received_kgs: null },
  ]);
  // Поступления — все оплаты, и по отказу тоже: деньги получены.
  assert.deepEqual(body.summary_table.received_by_currency, [
    { currency: "USD", amount: "2000.00", kgs: "175000.00" },
    { currency: "KGS", amount: "43750.00", kgs: "43750.00" },
    { currency: "EUR", amount: "1000.00", kgs: null },
  ]);
  assert.equal(body.summary_table.paid_unknown, 1);
});

test("sales_report: за один месяц — план отдела и менеджеров, остаток, и менеджер с планом без продаж", async () => {
  const { body } = await salesReportCall(salesSource({
    to_month: "2026-09", rows: salesRows.slice(0, 2),
    targets: [
      { month: "2026-09", manager_label: null, target: 10 },
      { month: "2026-09", manager_label: "Менеджер Альфа", target: 4 },
      { month: "2026-09", manager_label: "Менеджер Гамма", target: 3 },
    ],
  }));
  assert.deepEqual(body.summary_table.total, { plan: 10, fact: 2, rest: 8, received_kgs: "131250.00" });
  assert.deepEqual(body.summary_table.managers, [
    { manager: "Альфа", plan: 4, fact: 2, rest: 2, received_kgs: "131250.00" },
    { manager: "Менеджер Гамма", plan: 3, fact: 0, rest: 3, received_kgs: "0.00" },
  ]);
  assert.deepEqual(body.plan, [{ month: "2026-09", sales: 2, plan: 10 }]);
});

test("sales_report: ответ базы не разобрался — ошибка, а не сырые строки", async () => {
  for (const data of [
    salesSource({ rows: [{ ...salesRows[0], unexpected: true }] }),
    salesSource({ rates: null }),
    salesSource({ received: [{ month: "2026-09", currency: "USD", amount: 1100, students: 1 }] }),
    salesSource({ received: undefined }),
    { items: [] },
  ]) {
    const { result, body, toolCalls } = await salesReportCall(data);
    assert.equal(result.isError, true);
    assert.equal(body.error_code, "internal_error");
    assert.doesNotMatch(result.content[0].text, /Менеджер|service_cost/u);
    assert.equal(toolCalls().length, 1);
  }
});

const REPORTS_SQL = readFileSync(new URL(
  `../supabase/migrations/${readdirSync(new URL("../supabase/migrations/", import.meta.url))
    .find((name) => name.endsWith("_platform_ai_agent_sales_reports.sql"))}`,
  import.meta.url,
), "utf8");

test("отчёты ОП: в запуске по событию закрытые миграцией отчётов инструменты не доходят до базы без её разрешения", async () => {
  const closed = /p_tool IN \(([^)]*)\)/u.exec(REPORTS_SQL)[1].match(/[a-z_]+/gu);
  assert.deepEqual([...closed].sort(), ["funnel_stats", "sales_activity", "sales_report", "student_debts"]);
  const args = {
    sales_report: { from_month: "2026-09" }, funnel_stats: { from: "2026-09-01", to: "2026-09-30" },
    sales_activity: { from: "2026-09-01", to: "2026-09-30" }, student_debts: {}, list_conversations: {},
  };
  const denied = () => ({ data: { scoped: true, allowed: false, reason: "report" }, error: null });
  for (const name of [...closed, "list_conversations"]) {
    const { handler, toolCalls, state } = harness({ principal: DIRECTOR, rpc: rpcWith(() => ({ data: {}, error: null }), { principal: DIRECTOR }), scope: denied });
    const { body } = await toolCall(handler, name, args[name]);
    assert.equal(body.error_code, "forbidden", name);
    assert.equal(toolCalls().length, 0, `${name}: функция инструмента не вызывается`);
    assert.equal(state.calls.filter((entry) => entry.functionName === "ai_agent_mcp_scope_check_v1").length, 1, name);
  }
  // Справочник тоже сверяется с базой (граница события решается там) и проходит, когда она разрешает.
  const allowed = () => ({ data: { scoped: true, allowed: true, reason: null }, error: null });
  const other = harness({ principal: DIRECTOR, rpc: rpcWith(() => ({ data: { items: [], next_cursor: null }, error: null }), { principal: DIRECTOR }), scope: allowed });
  assert.equal((await toolCall(other.handler, "list_staff", {})).result.isError, false);
  assert.equal(other.state.calls.filter((entry) => entry.functionName === "ai_agent_mcp_scope_check_v1").length, 1);
});

test("отчёты по всей организации: всё, что база закрывает в запуске по событию, приложение у неё спрашивает", async () => {
  // Список растёт миграциями, поэтому читается из всех: новый отчёт в SQL без строки в приложении уронит тест.
  // Отчёты закрыты общим списком (отчёты ОП) или своим условием с тем же отказом 'report'.
  const directory = new URL("../supabase/migrations/", import.meta.url);
  const closed = new Set(readdirSync(directory).filter((name) => name.endsWith(".sql")).flatMap((name) => {
    const sql = readFileSync(new URL(name, directory), "utf8");
    return [
      ...[...sql.matchAll(/p_tool IN \(('sales_report'[^)]*)\)/gu)].flatMap((found) => found[1].match(/[a-z0-9_]+/gu)),
      ...[...sql.matchAll(/IF p_tool = '([a-z0-9_]+)' THEN\s+RETURN jsonb_build_object\('scoped', TRUE, 'allowed', FALSE, 'reason', 'report'\)/gu)]
        .map((found) => found[1]),
    ];
  }));
  assert.ok(closed.has("admissions_report") && closed.has("sales_report"));
  const args = {
    sales_report: { from_month: "2026-09" }, funnel_stats: { from: "2026-09-01", to: "2026-09-30" },
    sales_activity: { from: "2026-09-01", to: "2026-09-30" },
  };
  const denied = () => ({ data: { scoped: true, allowed: false, reason: "report" }, error: null });
  // Обязательные аргументы нового отчёта — период: без них отказ был бы «неверные аргументы», а не охват.
  const period = { from: "2026-09-01", to: "2026-09-30" };
  const sample = (name) => args[name] ?? Object.fromEntries(
    (AI_AGENT_TOOLS.find((tool) => tool.name === name).inputSchema.required ?? []).map((key) => [key, period[key]]));
  for (const name of closed) {
    const { handler, toolCalls, state } = harness({ principal: DIRECTOR, rpc: rpcWith(() => ({ data: {}, error: null }), { principal: DIRECTOR }), scope: denied });
    const { body } = await toolCall(handler, name, sample(name));
    assert.equal(body.error_code, "forbidden", name);
    assert.equal(toolCalls().length, 0, `${name}: функция инструмента не вызывается`);
    assert.equal(state.calls.filter((entry) => entry.functionName === "ai_agent_mcp_scope_check_v1").length, 1, name);
  }
});

test("отчёты ОП: коды этапов, источников, причин и стран дополняются словами, что на экранах", async () => {
  const funnel = {
    by_source: [{ source: "other", count: 3 }, { source: "new_source", count: 1 }, { source: "previous_crm", count: 2 }],
    by_stage: [{ stage: "meeting_scheduled", count: 2 }, { stage: "closed", count: 1 }, { stage: "unsorted", count: 4 }], stage_entries: [{ stage: "qualified", leads: 1 }],
    closed: { count: 3, by_reason: { duplicate: 1, unknown: 2 } },
    open_now: { total: 2, by_stage: [{ stage: "new", count: 2 }], follow_up: [{ lead_id: registerId(8), stage: "qualified" }] },
    stuck: { count: 1, by_stage: [], oldest: [{ lead_id: registerId(9), stage: "no_answer", days: 12 }] },
  };
  const call = async (name, args, data) => {
    const { handler } = harness({ principal: DIRECTOR, rpc: rpcWith(() => ({ data, error: null }), { principal: DIRECTOR }) });
    const { result, body } = await toolCall(handler, name, args);
    assert.equal(result.isError, false, name);
    return body;
  };
  const body = await call("funnel_stats", { from: "2026-09-01", to: "2026-09-30" }, funnel);
  assert.deepEqual(body.by_source.slice(0, 2).map((row) => row.label), ["другой источник", "источник не распознан"]);
  // Перенесённые — не источник: своя подпись словами, без кода и названия прежней системы.
  const moved = body.by_source[2].label;
  assert.ok(!body.by_source.slice(0, 2).some((row) => row.label === moved) && !/previous|crm|amo/i.test(moved), moved);
  assert.deepEqual(body.by_stage.map((row) => row.label), ["Назначена встреча", "Закрыт", "Неразобранное"]);
  assert.equal(body.stage_entries[0].label, "Лид квалифицирован");
  assert.deepEqual(body.closed.by_reason, [{ label: "Дубликат", count: 1 }, { label: "причина не указана", count: 2 }]);
  assert.equal(body.open_now.by_stage[0].label, "Лид распределён");
  assert.equal(body.open_now.follow_up[0].label, "Лид квалифицирован");
  assert.deepEqual([body.stuck.oldest[0].label, body.stuck.oldest[0].days], ["Недозвон", 12]);

  const debts = await call("student_debts", {}, { largest: [{ country: "CN" }, { country: "Italy" }, { country: null }] });
  assert.deepEqual(debts.largest.map((row) => row.country), ["Китай", "Италия", null]);
});

test("B2B-отчёт: «Ждут вас», этапы и виды считает приложение, как экран «Партнёры»; строки и имена дальше не идут", async () => {
  const row = (kind, stage, extra = {}) => ({ kind, stage, doNotContact: false, pending: null, awaitingUs: false, reminderDue: false, ...extra });
  const report = {
    rows: [
      row("school", "found"),
      row("school", "contacted", { reminderDue: true }),
      row("agency", "replied", { awaitingUs: true }),
      row("university", "talks", { pending: "draft" }),
      row("university", "partner", { pending: "approved" }),
      row("other", "declined", { doNotContact: true, awaitingUs: true }),
    ],
    new_contacts_today: { count: 1, limit: 10 },
    in_period: { added: { count: 2, loaded_from_mail: 0 }, we_wrote: { partners: 1, messages: 1, first_time: 1 },
      they_wrote: { partners: 1, messages: 2, first_time: 0 } },
    partnership_leads: { moved_in_period: 3 }, rule: "правило", notes: ["заметка"],
  };
  const call = async (data) => {
    const { handler } = harness({ principal: DIRECTOR, rpc: rpcWith(() => ({ data, error: null }), { principal: DIRECTOR }) });
    return toolCall(handler, "b2b_report", { from: "2026-09-01", to: "2026-09-07" });
  };
  const { result, body } = await call(report);
  assert.equal(result.isError, false);
  assert.equal(body.rows, undefined, "строки партнёров агенту не отдаются");
  assert.deepEqual([body.now.partners, body.now.do_not_contact, body.now.waiting_for_us.total], [6, 1, 4]);
  assert.deepEqual(body.now.waiting_for_us.by_step,
    [{ label: "Отправить", count: 2 }, { label: "Ответить", count: 1 }, { label: "Напомнить", count: 1 }]);
  assert.deepEqual(body.now.by_stage.map((stage) => stage.count), [1, 0, 1, 1, 1, 1, 1]);
  assert.deepEqual(body.now.by_stage.map((stage) => stage.label).slice(4, 6), ["Переговоры", "Партнёр"]);
  assert.deepEqual(body.now.by_kind.slice(0, 2), [{ label: "Школа", count: 2 }, { label: "Вуз", count: 2 }]);
  assert.deepEqual([body.in_period, body.partnership_leads, body.new_contacts_today], [report.in_period, report.partnership_leads, report.new_contacts_today]);
  // Не тот ответ базы — отчёта нет, сырые строки не уходят.
  const broken = await call({ rows: "x" });
  assert.deepEqual([broken.result.isError, broken.body.error_code], [true, "internal_error"]);
});

test("B2B-отчёт: в запуске по событию приложение спрашивает базу и не зовёт инструмент после отказа", async () => {
  const denied = () => ({ data: { scoped: true, allowed: false, reason: "report" }, error: null });
  const { handler, toolCalls, state } = harness({ principal: DIRECTOR, rpc: rpcWith(() => ({ data: {}, error: null }), { principal: DIRECTOR }), scope: denied });
  const { body } = await toolCall(handler, "b2b_report", { from: "2026-09-01", to: "2026-09-07" });
  assert.equal(body.error_code, "forbidden");
  assert.equal(toolCalls().length, 0);
  assert.equal(state.calls.filter((entry) => entry.functionName === "ai_agent_mcp_scope_check_v1").length, 1);
});

test("расходы компании: в запуске по событию приложение спрашивает базу и не зовёт инструмент", async () => {
  const denied = () => ({ data: { scoped: true, allowed: false, reason: "report" }, error: null });
  const { handler, toolCalls, state } = harness({ principal: DIRECTOR, rpc: rpcWith(() => ({ data: {}, error: null }), { principal: DIRECTOR }), scope: denied });
  const { body } = await toolCall(handler, "expenses_report", { from: "2026-12-01", to: "2026-12-31" });
  assert.equal(body.error_code, "forbidden");
  assert.equal(toolCalls().length, 0);
  assert.equal(state.calls.filter((entry) => entry.functionName === "ai_agent_mcp_scope_check_v1").length, 1);
});
