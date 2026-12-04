import assert from "node:assert/strict";
import test from "node:test";
import {
  GEMINI_ORIGIN, geminiFileUri, geminiJsonHeaders, geminiModelMethodUrl, geminiPostJson,
} from "../src/lib/integrations/gemini.ts";

test("URL builders target the v1beta Generative Language API", () => {
  assert.equal(GEMINI_ORIGIN, "https://generativelanguage.googleapis.com");
  assert.equal(geminiModelMethodUrl("gemini-3.7-flash", "generateContent"),
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.7-flash:generateContent");
  assert.equal(geminiModelMethodUrl("a/b c", "countTokens"), "https://generativelanguage.googleapis.com/v1beta/models/a/b c:countTokens");
  assert.equal(geminiModelMethodUrl("a/b c", "batchEmbedContents", { encodeModel: true }),
    "https://generativelanguage.googleapis.com/v1beta/models/a%2Fb%20c:batchEmbedContents");
  assert.equal(geminiFileUri("files/evo-abc"), "https://generativelanguage.googleapis.com/v1beta/files/evo-abc");
  assert.deepEqual(geminiJsonHeaders("k"), { "content-type": "application/json", "x-goog-api-key": "k" });
});

test("geminiPostJson sends one POST with shared headers and optional redirect rejection", async () => {
  const calls = [];
  const dispatch = async (url, init) => { calls.push({ url, init }); return new Response("{}"); };
  const signal = new AbortController().signal;
  await geminiPostJson(dispatch, "https://x/y", { apiKey: "k", body: "{\"a\":1}", signal, rejectRedirects: true });
  await geminiPostJson(dispatch, "https://x/z", { apiKey: "k", body: "b", signal });
  assert.deepEqual(calls[0].init, { method: "POST", redirect: "error", headers: geminiJsonHeaders("k"), body: "{\"a\":1}", signal });
  assert.equal(calls[0].url, "https://x/y");
  assert.deepEqual(calls[1].init, { method: "POST", headers: geminiJsonHeaders("k"), body: "b", signal });
  assert.equal("redirect" in calls[1].init, false);
});
