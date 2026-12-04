import assert from "node:assert/strict";
import test from "node:test";

import {
  ANTHROPIC_API_BASE_URL,
  ANTHROPIC_API_VERSION,
  anthropicHeaders,
  sendAnthropicRequest,
} from "../src/lib/integrations/anthropic.ts";

// One adapter for the Claude API (owner rule 04.12.2026): both callers — AI agents and Эви — send the same
// protocol version through it; each passes its own key and keeps its own retries and timeouts.

test("headers carry the caller's key, one protocol version and the beta value only when given", () => {
  assert.deepEqual({ ...anthropicHeaders("key-a") }, {
    "x-api-key": "key-a", "anthropic-version": ANTHROPIC_API_VERSION, "content-type": "application/json",
  });
  assert.deepEqual({ ...anthropicHeaders("key-b", "beta-1") }, {
    "x-api-key": "key-b", "anthropic-version": ANTHROPIC_API_VERSION, "anthropic-beta": "beta-1", "content-type": "application/json",
  });
  assert.ok(Object.isFrozen(anthropicHeaders("key-a")));
  assert.equal(ANTHROPIC_API_BASE_URL, "https://api.anthropic.com");
});

test("one request: method, headers, body, timeout signal and cache reach fetch; no body or cache when absent", async () => {
  const calls = [];
  const fetch = async (url, init) => { calls.push({ url, init }); return new Response("{}"); };
  const headers = anthropicHeaders("key-a");
  await sendAnthropicRequest({ fetch, url: `${ANTHROPIC_API_BASE_URL}/v1/messages`, method: "POST", headers, body: "{\"a\":1}", timeoutMs: 1_000, cache: "no-store" });
  await sendAnthropicRequest({ fetch, url: `${ANTHROPIC_API_BASE_URL}/v1/agents`, method: "GET", headers, timeoutMs: 1_000 });
  assert.equal(calls[0].url, "https://api.anthropic.com/v1/messages");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers, headers);
  assert.equal(calls[0].init.body, "{\"a\":1}");
  assert.equal(calls[0].init.cache, "no-store");
  assert.ok(calls[0].init.signal instanceof AbortSignal);
  assert.equal(calls[1].init.method, "GET");
  assert.equal("body" in calls[1].init, false);
  assert.equal("cache" in calls[1].init, false);
});

test("a timeout rejects with the TimeoutError Эви treats as final, not a network retry", async () => {
  const fetch = (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener("abort", () => reject(init.signal.reason));
  });
  const keepAlive = setTimeout(() => {}, 5_000); // AbortSignal.timeout's timer does not hold the event loop
  try {
    await assert.rejects(
      sendAnthropicRequest({ fetch, url: ANTHROPIC_API_BASE_URL, method: "GET", headers: anthropicHeaders("k"), timeoutMs: 5 }),
      (error) => error instanceof DOMException && error.name === "TimeoutError",
    );
  } finally {
    clearTimeout(keepAlive);
  }
});
