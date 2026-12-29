// Ссылка клиента на большой файл из быстрых ответов (миграция 506): `/f/<код>`. Поддельные база и хранилище, выдуманные
// данные; в сеть ничего не идёт.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { NextRequest, NextResponse } from "next/server.js";

import * as routes from "../src/lib/platform-route-contract.ts";
import * as origins from "../src/lib/platform-public-origin.ts";
import * as requestIds from "../src/lib/request-id.ts";
import * as sessionCookie from "../src/lib/session-cookie.ts";
import * as viewAs from "../src/lib/view-as.ts";
import * as requestTiming from "../src/lib/request-timing.ts";
import * as accountDeletion from "../src/lib/account-deletion-contract.ts";
import * as callback from "../src/lib/student-invite-callback-contract.ts";
import * as signupContract from "../src/lib/student-signup-confirmation-contract.ts";
import * as recoveryContract from "../src/lib/student-password-recovery-contract.ts";
import * as handoff from "../src/lib/supabase/access-handoff.ts";
import { createQuickReplyLinkHandler, QUICK_REPLY_LINK_RATE } from "../src/lib/server/quick-reply-link-route-handlers.ts";

const CODE = "0123456789abcdef".repeat(2); // выдуманный код ссылки
const ORG = "10000000-0000-4000-8000-000000000001";
const BLOB = "60000000-0000-4000-8000-000000000001";
const PATH = `${ORG}/${BLOB}/obzor-kampusa.mp4`;
const TARGET = Object.freeze({
  organizationId: ORG, fileName: "Обзор кампуса.mp4", mime: "video/mp4", blob: { id: BLOB, organization_id: ORG },
});

function stand({ target = TARGET, lookup, stored = false, signError = false } = {}) {
  const calls = { lookup: [], exists: [], upload: [], signed: [], bytes: 0 };
  const objects = new Set(stored ? [PATH] : []);
  const handler = createQuickReplyLinkHandler({
    lookup: lookup ?? (async (hash) => { calls.lookup.push(hash); return target; }),
    storage: () => ({
      exists: async (path) => { calls.exists.push(path); return objects.has(path); },
      upload: async (path, bytes, mime) => { calls.upload.push({ path, size: bytes.length, mime }); objects.add(path); return { error: null }; },
      createSignedUrl: async (path, seconds) => {
        calls.signed.push({ path, seconds });
        return signError ? { data: null, error: new Error("x") } : { data: { signedUrl: `https://storage.example.invalid/${path}?token=t` }, error: null };
      },
    }),
    blobBytes: async () => { calls.bytes += 1; await new Promise((resolve) => setTimeout(resolve, 5)); return new Uint8Array([1, 2, 3]); },
  });
  const request = (address = "203.0.113.5") => new Request(`https://app.example.invalid/f/${CODE}`, { headers: { "x-forwarded-for": address } });
  return { handler, calls, request };
}

test("переход по ссылке копирует файл один раз и ведёт на подписанный адрес на час", async () => {
  const { handler, calls, request } = stand();
  const response = await handler(request(), CODE);
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), `https://storage.example.invalid/${PATH}?token=t`);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.match(response.headers.get("x-robots-tag"), /noindex/u);
  assert.deepEqual(calls.lookup, [createHash("sha256").update(CODE).digest("hex")], "в базу идёт только хеш кода");
  assert.deepEqual(calls.upload, [{ path: PATH, size: 3, mime: "video/mp4" }]);
  assert.deepEqual(calls.signed, [{ path: PATH, seconds: 3600 }]);
  await handler(request(), CODE);
  assert.equal(calls.bytes, 1, "лежащий файл заново не собирается");
});

test("одновременные первые переходы делят одну копию", async () => {
  const { handler, calls, request } = stand();
  const responses = await Promise.all([handler(request(), CODE), handler(request("203.0.113.6"), CODE)]);
  assert.deepEqual(responses.map((response) => response.status), [302, 302]);
  assert.equal(calls.bytes, 1);
});

test("чужой, убранный и кривой код не открываются; сбой не выдаёт подробностей", async () => {
  for (const code of ["", "abc", `${CODE}0`, CODE.toUpperCase(), `${CODE.slice(0, 31)}g`]) {
    const { handler, calls, request } = stand();
    assert.equal((await handler(request(), code)).status, 404, code);
    assert.equal(calls.lookup.length, 0, "кривой код в базу не идёт");
  }
  const removed = await stand({ target: null }).handler(new Request("https://app.example.invalid/f/x"), CODE);
  assert.equal(removed.status, 404);
  assert.match(await removed.text(), /Файл больше не доступен/u);
  const broken = stand({ lookup: async () => { throw new Error("секрет базы"); } });
  const failed = await broken.handler(broken.request(), CODE);
  assert.equal(failed.status, 503);
  assert.doesNotMatch(await failed.text(), /секрет/u);
  const unsigned = stand({ signError: true });
  assert.equal((await unsigned.handler(unsigned.request(), CODE)).status, 503);
});

test("с одного адреса не больше предела переходов", async () => {
  const { handler, request } = stand({ stored: true });
  for (let index = 0; index < QUICK_REPLY_LINK_RATE.limit; index += 1) {
    assert.equal((await handler(request(), CODE)).status, 302);
  }
  const limited = await handler(request(), CODE);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "600");
  assert.equal((await handler(request("203.0.113.9"), CODE)).status, 302);
});

function loadProxy(onSupabase) {
  const output = ts.transpileModule(readFileSync(new URL("../src/proxy.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const dependencies = {
    "next/server": { NextRequest, NextResponse },
    "@/lib/platform-route-contract": routes,
    "@/lib/platform-public-origin": origins,
    "@/lib/request-id": requestIds,
    "@/lib/session-cookie": sessionCookie,
    "@/lib/view-as": viewAs,
    "@/lib/request-timing": requestTiming,
    "@/lib/account-deletion-contract": accountDeletion,
    "@/lib/student-invite-callback-contract": callback,
    "@/lib/student-signup-confirmation-contract": signupContract,
    "@/lib/student-password-recovery-contract": recoveryContract,
    "@/lib/supabase/config": { getSupabasePublicConfig: () => { onSupabase(); return { url: "https://supabase.example.test", publishableKey: "synthetic" }; } },
    "@supabase/ssr": { createServerClient: () => { onSupabase(); return {}; } },
    "@/lib/supabase/platform-authority": { readPlatformAuthoritySnapshot: async () => ({ result: { status: "invalid" }, rows: {} }) },
    "@/lib/supabase/student-portal-authority": { readStudentPortalAuthorityRows: async () => ({ result: { status: "invalid" }, rows: {} }), isStudentAuthorityRow: () => false },
    "@/lib/supabase/access-handoff": handoff,
  };
  const compiled = { exports: {} };
  new Function("require", "module", "exports", output)((name) => dependencies[name], compiled, compiled.exports);
  return compiled.exports.proxy;
}

const proxyRequest = (host, path, method = "GET") => new NextRequest(`https://${host}${path}`, { method, headers: { host } });

test("proxy пускает только GET и HEAD по точному коду, без сессии, и не пишет код в журнал", async (t) => {
  let supabase = 0;
  const proxy = loadProxy(() => { supabase += 1; });
  const lines = [];
  t.mock.method(console, "info", (line) => lines.push(line));
  for (const host of ["app.evoadmissions.com", "crm.evoadmissions.com"]) {
    for (const method of ["GET", "HEAD"]) {
      const response = await proxy(proxyRequest(host, `/f/${CODE}`, method));
      assert.equal(response.headers.get("x-middleware-next"), "1", `${method} ${host}`);
      assert.equal(response.headers.get("location"), null);
    }
  }
  for (const [method, path] of [["POST", `/f/${CODE}`], ["GET", "/f"], ["GET", "/f/abc"], ["GET", `/f/${CODE}0`], ["GET", `/f/${CODE}/x`]]) {
    assert.equal((await proxy(proxyRequest("app.evoadmissions.com", path, method))).status, 404, `${method} ${path}`);
  }
  assert.equal(supabase, 0);
  assert.ok(lines.length > 0 && lines.every((line) => !line.includes(CODE)), "кода в журнале нет");
  assert.ok(lines.some((line) => line.includes('"/f/[code]"')));
});
