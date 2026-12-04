import assert from "node:assert/strict";
import test from "node:test";

import { createStatelessSupabaseClient } from "../src/lib/supabase/stateless-client.ts";

// One stateless Supabase client for every server place that needs one (owner rule 04.12.2026). Checked on the real
// supabase-js client: nothing is stored, refreshed or read from the URL, and a bearer token is sent only when given.
const CONFIG = Object.freeze({ url: "http://127.0.0.1:1", publishableKey: "sb_publishable_test" });

test("the client keeps no session: no storage, no refresh, no session from the URL", () => {
  for (const client of [createStatelessSupabaseClient(CONFIG), createStatelessSupabaseClient(CONFIG, { flowType: "implicit" })]) {
    assert.equal(client.auth.persistSession, false);
    assert.equal(client.auth.autoRefreshToken, false);
    assert.equal(client.auth.detectSessionInUrl, false);
    assert.equal(client.auth.flowType, "implicit");
  }
});

test("a bearer token becomes the Authorization header only when the caller passes one", () => {
  assert.equal(createStatelessSupabaseClient(CONFIG, { accessToken: "a.b.c" }).headers.Authorization, "Bearer a.b.c");
  assert.equal("Authorization" in createStatelessSupabaseClient(CONFIG).headers, false);
});
