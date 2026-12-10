import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  createStudentPortalInviteAcceptanceHandler,
  createStudentPortalRegistrationHandler,
  createStudentPortalRegistrationLinkCheckHandler,
  createStudentPortalRegistrationResendHandler,
} from "../src/lib/server/student-portal-intake-route-handlers.ts";
import { invitedNamePrefill } from "../src/lib/student-invited-name.ts";
import { createRecoveryRateLimiter } from "../src/lib/student-password-recovery-rate-limit.ts";
import { STUDENT_APPLICATION_CONSENT_VERSION } from "../src/lib/student-application-contract.ts";

// PORT-9a (docs/PLAN_CHANGES.md): the two narrow intake route handlers of the
// iPhone анкета path. Both are thin adapters — these tests pin the adapter
// boundary (transport, exact-key contract, status mapping, reuse call shapes)
// while the business rules stay in the untouched shared functions
// (createPublicStudentAccount, resolveStudentInviteReceiptIdentity).

const BEARER_TOKEN = "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln";
const PASSWORD = randomUUID();
const AUTH_USER_ID = "3f6a1e9c-2b3d-4c5e-8f90-123456789abc";

// A draft that passes the real validateStudentApplicationDraft
// (src/lib/student-application-contract.ts:55-84) — the handler runs the
// SAME validator the web wizard and createPublicStudentAccount use.
function validDraft() {
  return {
    schemaVersion: 1,
    requestId: AUTH_USER_ID,
    firstName: "Айдана",
    lastName: "Осмонова",
    phone: "+996 555 112233",
    destinationCountries: ["CN", "MY"],
    intakeSeason: "autumn",
    intakeYear: 2027,
    educationLevel: "high_school",
    averageGrade: 4.5,
    gradeScale: "5",
    studyFields: ["Инженерия"],
    studyLevels: ["bachelor"],
    nationality: "KG",
    english: { mode: "self", level: "intermediate" },
    tuitionBudget: "5000_10000",
    fundingSource: "family",
    consent: true,
    consentVersion: STUDENT_APPLICATION_CONSENT_VERSION,
  };
}

const INVITE = "a".repeat(32);
function regBody(overrides = {}) {
  return { questionnaire: validDraft(), email: "user@example.com", password: PASSWORD, invite: INVITE, aiConsent: true, ...overrides };
}

function registrationRequest({
  body = regBody(),
  contentType = "application/json",
  raw,
} = {}) {
  return new Request("https://app.evoadmissions.com/api/portal/registration", {
    method: "POST",
    headers: { "X-EVO-Registration-Flow": "email-confirmation-v2", ...(contentType === null ? {} : { "content-type": contentType }) },
    body: raw ?? JSON.stringify(body),
  });
}

const PENDING = { status: "pending_confirmation", maskedEmail: "u***@example.com", expiresAt: "2026-09-22T00:00:00Z", retryAfterSeconds: null, dispatch: "accepted", resendCapability: `v1.${"A".repeat(16)}.AA.${"A".repeat(22)}` };

function accountStub(status = "pending_confirmation") {
  const calls = [];
  return {
    calls,
    async createAccount(email, password, draft, invite, aiConsent) {
      calls.push({ email, password, draft, invite, aiConsent });
      return status === "pending_confirmation"
        ? PENDING
        : { status };
    },
  };
}

test("registration rejects a non-JSON content type before touching the account path", async () => {
  const account = accountStub();
  const handler = createStudentPortalRegistrationHandler(account);
  const response = await handler(registrationRequest({ contentType: "text/plain" }));
  assert.equal(response.status, 415);
  assert.deepEqual(await response.json(), { status: "invalid" });
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(account.calls.length, 0);
});

test("registration accepts the charset-suffixed JSON content type", async () => {
  const account = accountStub();
  const handler = createStudentPortalRegistrationHandler(account);
  const response = await handler(
    registrationRequest({ contentType: "application/json; charset=utf-8" }),
  );
  assert.equal(response.status, 202);
  assert.equal(account.calls.length, 1);
});

test("registration rejects unparseable JSON and non-object bodies", async () => {
  const account = accountStub();
  const handler = createStudentPortalRegistrationHandler(account);
  for (const raw of ["not-json{", "null", "[]", "\"string\""]) {
    const response = await handler(registrationRequest({ raw }));
    assert.equal(response.status, 400, raw);
    assert.deepEqual(await response.json(), { status: "invalid" });
  }
  assert.equal(account.calls.length, 0);
});

test("registration enforces the exact-key contract of the web action", async () => {
  const account = accountStub();
  const handler = createStudentPortalRegistrationHandler(account);
  for (const body of [
    { questionnaire: validDraft(), email: "user@example.com" },
    { questionnaire: validDraft(), email: "user@example.com", password: PASSWORD, invite: INVITE },
    regBody({ extra: 1 }),
    regBody({ email: 5 }),
    regBody({ questionnaire: "{}" }),
    regBody({ invite: 5 }),
    regBody({ aiConsent: false }),
    regBody({ aiConsent: "granted" }),
  ]) {
    const response = await handler(registrationRequest({ body }));
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { status: "invalid" });
  }
  assert.equal(account.calls.length, 0);
});

test("registration mirrors the 12000-character questionnaire ceiling", async () => {
  const account = accountStub();
  const handler = createStudentPortalRegistrationHandler(account);
  const oversized = validDraft();
  oversized.studyFields = [`Инженерия${"x".repeat(90)}`];
  oversized.firstName = "x".repeat(60);
  // Inflate above 12 000 serialized characters while staying a JSON object.
  const body = {
    ...regBody(),
    questionnaire: { ...oversized, padding: "y".repeat(12001) },
  };
  const response = await handler(registrationRequest({ body }));
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { status: "invalid" });
  assert.equal(account.calls.length, 0);
});

test("registration caps the whole body at 16 KiB", async () => {
  const account = accountStub();
  const handler = createStudentPortalRegistrationHandler(account);
  const response = await handler(
    registrationRequest({ raw: `{"questionnaire":{"a":"${"y".repeat(17000)}"}}` }),
  );
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { status: "invalid" });
  assert.equal(account.calls.length, 0);
});

test("registration revalidates the draft with the shared contract validator", async () => {
  const account = accountStub();
  const handler = createStudentPortalRegistrationHandler(account);
  const noConsent = validDraft();
  noConsent.consent = false;
  const response = await handler(
    registrationRequest({ body: regBody({ questionnaire: noConsent }) }),
  );
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { status: "invalid" });
  assert.equal(account.calls.length, 0);
});

test("registration normalizes email exactly like the web action and passes the draft through", async () => {
  const account = accountStub();
  const handler = createStudentPortalRegistrationHandler(account);
  const response = await handler(
    registrationRequest({
      body: regBody({ email: "  User@Example.COM " }),
    }),
  );
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), PENDING);
  assert.equal(account.calls.length, 1);
  assert.equal(account.calls[0].email, "user@example.com");
  assert.equal(account.calls[0].password, PASSWORD);
  assert.deepEqual(account.calls[0].draft, validDraft());
  // The invite and the AI consent reach the shared account function (SEC-1).
  assert.equal(account.calls[0].invite, INVITE);
  assert.equal(account.calls[0].aiConsent, true);
});

test("registration without an invite reaches account creation with an empty link (open since 10.12.2026)", async () => {
  const account = accountStub();
  const handler = createStudentPortalRegistrationHandler(account);
  const response = await handler(registrationRequest({ body: regBody({ invite: "" }) }));
  assert.ok(response.ok);
  assert.equal(account.calls.length, 1);
  assert.equal(account.calls[0].invite, "");
});

test("an unusable personal link still answers 403 invite", async () => {
  const handler = createStudentPortalRegistrationHandler(accountStub("invite"));
  const response = await handler(registrationRequest({ body: regBody({ invite: "x".repeat(32) }) }));
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { status: "invite" });
});

test("registration requires the current consent version like the web action", async () => {
  const account = accountStub();
  const handler = createStudentPortalRegistrationHandler(account);
  const old = validDraft();
  old.consentVersion = "2026-01-01";
  for (const body of [regBody({ questionnaire: old }), regBody({ email: "not-an-email" })]) {
    const response = await handler(registrationRequest({ body }));
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { status: "invalid" });
  }
  assert.equal(account.calls.length, 0);
});

test("registration maps every account-creation status to its HTTP code", async () => {
  for (const [status, httpStatus] of [
    ["invalid", 400],
    ["password", 400],
    ["password_too_long", 400],
    ["conflict", 409],
    ["rate_limit", 429],
    ["unavailable", 503],
    ["create_unknown", 503],
    ["invite", 403],
  ]) {
    const account = accountStub(status);
    const handler = createStudentPortalRegistrationHandler(account);
    const response = await handler(registrationRequest());
    assert.equal(response.status, httpStatus, status);
    assert.deepEqual(await response.json(), { status });
    assert.equal(account.calls.length, 1, status);
  }
});

// --- invite acceptance ---

function acceptedReceipt(overrides = {}) {
  return {
    status: "matched",
    receiptId: "20000000-0000-4000-8000-000000000002",
    receiptVersion: 3,
    inviteGeneration: 1,
    provisioningState: "invite_succeeded",
    inviteDeliveryStatus: "accepted",
    accountPending: true,
    authorityActivated: false,
    intakeFlow: "anketa_v1",
    displayName: "Айдана Осмонова",
    ...overrides,
  };
}

function inviteStub({
  claimsError = null,
  claims = { sub: AUTH_USER_ID, email: "User@Example.com " },
  receipt = acceptedReceipt(),
  resolveResult,
} = {}) {
  const clientCalls = [];
  const claimsCalls = [];
  const resolveCalls = [];
  return {
    clientCalls,
    claimsCalls,
    resolveCalls,
    dependencies: {
      createClient(accessToken) {
        clientCalls.push(accessToken);
        return {
          auth: {
            async getClaims(jwt) {
              claimsCalls.push(jwt);
              return claimsError
                ? { data: null, error: claimsError }
                : { data: { claims }, error: null };
            },
          },
        };
      },
      createReceiptStore: () => ({
        async resolveIdentity(input) {
          resolveCalls.push(input);
          return resolveResult ?? receipt;
        },
      }),
    },
  };
}

function inviteRequest(authorization) {
  return new Request(
    "https://app.evoadmissions.com/api/portal/invite-acceptance",
    {
      method: "POST",
      headers: authorization === undefined ? {} : { authorization },
    },
  );
}

test("invite acceptance is bearer-only: absent and malformed credentials are 401 without any client", async () => {
  for (const authorization of [undefined, "Bearer", "Bearer not-a-jwt", `Basic ${BEARER_TOKEN}`, "Bearer a.b.c extra"]) {
    const invite = inviteStub();
    const handler = createStudentPortalInviteAcceptanceHandler(invite.dependencies);
    const response = await handler(inviteRequest(authorization));
    assert.equal(response.status, 401, String(authorization));
    assert.deepEqual(await response.json(), { status: "authentication_required" });
    assert.equal(invite.clientCalls.length, 0, String(authorization));
    assert.equal(invite.resolveCalls.length, 0, String(authorization));
  }
});

test("invite acceptance verifies the exact token with Supabase Auth and stops on rejection", async () => {
  const invite = inviteStub({ claimsError: { name: "AuthInvalidJwtError", message: "invalid JWT" } });
  const handler = createStudentPortalInviteAcceptanceHandler(invite.dependencies);
  const response = await handler(inviteRequest(`Bearer ${BEARER_TOKEN}`));
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { status: "authentication_required" });
  assert.deepEqual(invite.clientCalls, [BEARER_TOKEN]);
  assert.deepEqual(invite.claimsCalls, [BEARER_TOKEN]);
  assert.equal(invite.resolveCalls.length, 0);
});

test("invite acceptance rejects claims that do not normalize to an invite identity", async () => {
  for (const claims of [
    { sub: AUTH_USER_ID },
    { email: "user@example.com" },
    { sub: "not-a-uuid", email: "user@example.com" },
    { sub: AUTH_USER_ID, email: "not an email" },
  ]) {
    const invite = inviteStub({ claims });
    const handler = createStudentPortalInviteAcceptanceHandler(invite.dependencies);
    const response = await handler(inviteRequest(`Bearer ${BEARER_TOKEN}`));
    assert.equal(response.status, 401, JSON.stringify(claims));
    assert.equal(invite.resolveCalls.length, 0, JSON.stringify(claims));
  }
});

test("invite acceptance resolves the receipt with markAccepted=true and returns the receipt facts", async () => {
  const invite = inviteStub();
  const handler = createStudentPortalInviteAcceptanceHandler(invite.dependencies);
  const response = await handler(inviteRequest(`Bearer ${BEARER_TOKEN}`));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: "accepted",
    intakeFlow: "anketa_v1",
    accountPending: true,
    displayName: "Айдана Осмонова",
  });
  assert.equal(response.headers.get("cache-control"), "no-store");
  // The same normalization the web callback applies (trim + lowercase), and
  // the same acceptance semantics (student-invite-session.ts:70-93).
  assert.deepEqual(invite.resolveCalls, [
    {
      authUserId: AUTH_USER_ID,
      normalizedEmail: "user@example.com",
      markAccepted: true,
    },
  ]);
});

test("invite acceptance passes legacy receipts through with their honest flow", async () => {
  const invite = inviteStub({
    receipt: acceptedReceipt({ intakeFlow: "legacy", accountPending: false, displayName: null }),
  });
  const handler = createStudentPortalInviteAcceptanceHandler(invite.dependencies);
  const response = await handler(inviteRequest(`Bearer ${BEARER_TOKEN}`));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: "accepted",
    intakeFlow: "legacy",
    accountPending: false,
    displayName: null,
  });
});

test("invite acceptance requires an accepted matched receipt", async () => {
  for (const resolveResult of [
    { status: "mismatch" },
    acceptedReceipt({ inviteDeliveryStatus: "issued" }),
  ]) {
    const invite = inviteStub({ resolveResult });
    const handler = createStudentPortalInviteAcceptanceHandler(invite.dependencies);
    const response = await handler(inviteRequest(`Bearer ${BEARER_TOKEN}`));
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { status: "mismatch" });
  }
});

test("invite acceptance maps store unavailability to 503", async () => {
  const invite = inviteStub({ resolveResult: { status: "unavailable" } });
  const handler = createStudentPortalInviteAcceptanceHandler(invite.dependencies);
  const response = await handler(inviteRequest(`Bearer ${BEARER_TOKEN}`));
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { status: "unavailable" });
});

// --- route files stay 5-line delegators (PORT-8a source-pin style) ---

test("intake route files delegate to the shared handlers on the node runtime", () => {
  const registration = readFileSync(
    new URL("../src/app/api/portal/registration/route.ts", import.meta.url),
    "utf8",
  );
  assert.match(registration, /createStudentPortalRegistrationHandler\(\)/u);
  assert.match(registration, /export const runtime = "nodejs";/u);
  assert.match(registration, /export const dynamic = "force-dynamic";/u);
  assert.doesNotMatch(registration, /GET|PUT|DELETE/u);

  const acceptance = readFileSync(
    new URL("../src/app/api/portal/invite-acceptance/route.ts", import.meta.url),
    "utf8",
  );
  assert.match(acceptance, /createStudentPortalInviteAcceptanceHandler\(\)/u);
  assert.match(acceptance, /export const runtime = "nodejs";/u);
  assert.match(acceptance, /export const dynamic = "force-dynamic";/u);
  assert.doesNotMatch(acceptance, /GET|PUT|DELETE/u);

  const linkCheck = readFileSync(
    new URL("../src/app/api/portal/registration/link-check/route.ts", import.meta.url),
    "utf8",
  );
  assert.match(linkCheck, /export const POST = createStudentPortalRegistrationLinkCheckHandler\(\);/u);
  assert.match(linkCheck, /export const runtime = "nodejs";/u);
  assert.match(linkCheck, /export const dynamic = "force-dynamic";/u);
  assert.doesNotMatch(linkCheck, /GET|PUT|DELETE/u);
});

test("old registration transport stops before reading body or creating identity", async () => {
  const account = accountStub();
  const handler = createStudentPortalRegistrationHandler(account);
  for (const version of [null, "old", "email-confirmation-v1", "email-confirmation-v2,old"]) {
    const request = registrationRequest();
    if (version === null) request.headers.delete("X-EVO-Registration-Flow");
    else request.headers.set("X-EVO-Registration-Flow", version);
    const response = await handler(request);
    assert.equal(response.status, 426);
    assert.equal(request.bodyUsed, false);
    assert.deepEqual(await response.json(), {status:"upgrade_required"});
  }
  assert.equal(account.calls.length,0);
});

test("resend accepts only exact bounded cap JSON and current transport", async () => {
  const calls=[];
  const handler=createStudentPortalRegistrationResendHandler({resend:async cap=>{calls.push(cap);return PENDING;}});
  const request=raw=>new Request("https://app.evoadmissions.com/api/portal/registration/resend",{method:"POST",headers:{"content-type":"application/json","X-EVO-Registration-Flow":"email-confirmation-v2"},body:raw});
  const valid=JSON.stringify({cap:PENDING.resendCapability});
  for(const raw of ["null","[]","{}",JSON.stringify({cap:PENDING.resendCapability,email:"x"}),JSON.stringify({cap:1}),JSON.stringify({cap:"x"}),`{"cap":"${PENDING.resendCapability}","cap":"${PENDING.resendCapability}"}`,`{"\\u0063ap":"${PENDING.resendCapability}"}`,"x".repeat(17000)]) {
    assert.equal((await handler(request(raw))).status,400);
  }
  assert.equal(calls.length,0);
  const old=request(valid);old.headers.delete("X-EVO-Registration-Flow");assert.equal((await handler(old)).status,426);assert.equal(old.bodyUsed,false);
  const response=await handler(request(valid));assert.equal(response.status,202);assert.deepEqual(await response.json(),PENDING);assert.deepEqual(calls,[PENDING.resendCapability]);
});

test("resend maps terminal statuses and errors without leaking internal fields",async()=>{
  for(const [status,code] of [["confirmed",200],["expired",410],["rate_limit",429],["account_conflict",409],["unavailable",503]]) {
    const handler=createStudentPortalRegistrationResendHandler({resend:async()=>({status,privateValue:"never return"})});
    const request=new Request("https://app.evoadmissions.com/api/portal/registration/resend",{method:"POST",headers:{"content-type":"application/json","X-EVO-Registration-Flow":"email-confirmation-v2"},body:JSON.stringify({cap:PENDING.resendCapability})});
    const response=await handler(request);assert.equal(response.status,code);assert.deepEqual(await response.json(),{status});assert.equal(response.headers.get("cache-control"),"no-store");
  }
});

// --- проверка личной ссылки регистрации для приложения (G11 аудита паритета 25.11.2026) ---

const LINK = "b".repeat(32);
function linkRequest({ body = { invite: LINK }, contentType = "application/json", raw, ip = "203.0.113.7", extraHeaders = {} } = {}) {
  return new Request("https://app.evoadmissions.com/api/portal/registration/link-check", {
    method: "POST",
    headers: {
      ...(contentType === null ? {} : { "content-type": contentType }),
      "x-forwarded-for": ip,
      ...extraHeaders,
    },
    body: raw ?? JSON.stringify(body),
  });
}
function checkStub(result) {
  const calls = [];
  return {
    calls,
    async check(token) {
      calls.push(token);
      if (result instanceof Error) throw result;
      return result;
    },
  };
}
const freshLimiter = () => createRecoveryRateLimiter();

test("link check answers every link state with its status and nothing else", async () => {
  const cases = [
    [{ status: "valid", displayName: "Айдана Осмонова" }, { status: "valid", firstName: "Айдана", lastName: "Осмонова" }],
    [{ status: "valid", displayName: "Айдана" }, { status: "valid", firstName: "Айдана", lastName: "" }],
    [{ status: "valid", displayName: null }, { status: "valid", firstName: null, lastName: null }],
    [{ status: "valid", displayName: "   " }, { status: "valid", firstName: null, lastName: null }],
    [{ status: "used" }, { status: "used" }],
    [{ status: "expired" }, { status: "expired" }],
    [{ status: "unknown" }, { status: "unknown" }],
    [{ status: "unavailable" }, { status: "unavailable" }],
  ];
  for (const [result, expected] of cases) {
    const stub = checkStub(result);
    const response = await createStudentPortalRegistrationLinkCheckHandler({ check: stub.check, limiter: freshLimiter() })(linkRequest());
    assert.equal(response.status, 200, JSON.stringify(result));
    assert.deepEqual(await response.json(), expected, JSON.stringify(result));
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual(stub.calls, [LINK]);
  }
});

test("link check never echoes anything beyond the status and the invited name", async () => {
  const stub = checkStub({ status: "valid", displayName: "Айдана Осмонова", leadId: "lead-1", email: "x@example.com", hash: "abc" });
  const response = await createStudentPortalRegistrationLinkCheckHandler({ check: stub.check, limiter: freshLimiter() })(linkRequest());
  assert.deepEqual(Object.keys(await response.json()).sort(), ["firstName", "lastName", "status"]);
});

test("link check turns a failing check into the unavailable status, not a crash", async () => {
  const stub = checkStub(new Error("database down: secret detail"));
  const response = await createStudentPortalRegistrationLinkCheckHandler({ check: stub.check, limiter: freshLimiter() })(linkRequest());
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.deepEqual(JSON.parse(text), { status: "unavailable" });
  assert.doesNotMatch(text, /secret|database/u);
});

test("link check requires JSON, one exact key and a bounded string before any lookup", async () => {
  const stub = checkStub({ status: "valid", displayName: null });
  const handler = createStudentPortalRegistrationLinkCheckHandler({ check: stub.check, limiter: freshLimiter() });
  const rejected = [
    [linkRequest({ contentType: "text/plain" }), 415],
    [linkRequest({ contentType: null }), 415],
    [linkRequest({ raw: "{not json" }), 400],
    [linkRequest({ raw: "[]" }), 400],
    [linkRequest({ raw: "null" }), 400],
    [linkRequest({ body: {} }), 400],
    [linkRequest({ body: { invite: LINK, extra: 1 } }), 400],
    [linkRequest({ body: { token: LINK } }), 400],
    [linkRequest({ body: { invite: 5 } }), 400],
    [linkRequest({ body: { invite: null } }), 400],
    [linkRequest({ body: { invite: "c".repeat(257) } }), 400],
    [linkRequest({ raw: JSON.stringify({ invite: "d".repeat(600) }) }), 400],
  ];
  for (const [request, status] of rejected) {
    const response = await handler(request);
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { status: "invalid" });
  }
  assert.deepEqual(stub.calls, []);
  const charset = await handler(linkRequest({ contentType: "application/json; charset=utf-8" }));
  assert.equal(charset.status, 200);
  assert.deepEqual(stub.calls, [LINK]);
});

test("link check passes a malformed token to the shared check, which answers unknown without a lookup", async () => {
  // Обработчик не дублирует правило токена: решает общая `checkRegistrationLink` (32 символа base64url, иначе unknown).
  const stub = checkStub({ status: "unknown" });
  const response = await createStudentPortalRegistrationLinkCheckHandler({ check: stub.check, limiter: freshLimiter() })(linkRequest({ body: { invite: "not-a-real-token" } }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "unknown" });
  assert.deepEqual(stub.calls, ["not-a-real-token"]);
});

test("link check is rate limited per client address and counts malformed requests too", async () => {
  const stub = checkStub({ status: "used" });
  const limiter = freshLimiter();
  const handler = createStudentPortalRegistrationLinkCheckHandler({ check: stub.check, limiter, rule: { limit: 3, windowMs: 60_000 } });
  assert.equal((await handler(linkRequest())).status, 200);
  assert.equal((await handler(linkRequest({ raw: "{bad" }))).status, 400);
  assert.equal((await handler(linkRequest())).status, 200);
  const limited = await handler(linkRequest());
  assert.equal(limited.status, 429);
  assert.deepEqual(await limited.json(), { status: "rate_limit" });
  assert.equal(limited.headers.get("cache-control"), "no-store");
  // Лимит исчерпан до разбора тела и до обращения к базе: проверки было ровно две.
  assert.equal(stub.calls.length, 2);
  // Другой адрес считается отдельно; в списке адресов берётся последний, его дописал прокси.
  assert.equal((await handler(linkRequest({ ip: "198.51.100.9" }))).status, 200);
  assert.equal((await handler(linkRequest({ ip: "198.51.100.1, 198.51.100.9" }))).status, 200);
  assert.equal((await handler(linkRequest({ ip: "2001:db8:1:2::5" }))).status, 200);
  // IPv6 считается по блоку /64: другой адрес того же блока делит лимит.
  const sameBlock = createStudentPortalRegistrationLinkCheckHandler({ check: stub.check, limiter: freshLimiter(), rule: { limit: 1, windowMs: 60_000 } });
  assert.equal((await sameBlock(linkRequest({ ip: "2001:db8:1:2::5" }))).status, 200);
  assert.equal((await sameBlock(linkRequest({ ip: "2001:db8:1:2::99" }))).status, 429);
});

test("link check limit expires with its window", async () => {
  const stub = checkStub({ status: "expired" });
  const limiter = freshLimiter();
  const key = "registration-link-check:ip4:203.0.113.7";
  const rule = { limit: 1, windowMs: 1_000 };
  assert.equal(limiter.consume(key, rule, 1_000), true);
  assert.equal(limiter.consume(key, rule, 1_500), false);
  assert.equal(limiter.consume(key, rule, 2_100), true);
  const handler = createStudentPortalRegistrationLinkCheckHandler({ check: stub.check, limiter, rule: { limit: 1_000_000, windowMs: 1 } });
  assert.equal((await handler(linkRequest())).status, 200);
});

test("invited name prefill is the one function the /apply page and the link check share", () => {
  // Раньше это была приватная функция страницы, скопированная в обработчик; теперь копии нет (рецензия #1563, L4).
  const page = readFileSync(new URL("../src/app/apply/page.tsx", import.meta.url), "utf8");
  assert.match(page, /import \{ invitedNamePrefill \} from "@\/lib\/student-invited-name";/u);
  assert.doesNotMatch(page, /function invitedNamePrefill/u);
  const handlers = readFileSync(new URL("../src/lib/server/student-portal-intake-route-handlers.ts", import.meta.url), "utf8");
  assert.match(handlers, /import \{ invitedNamePrefill \} from "\.\.\/student-invited-name\.ts";/u);
  assert.doesNotMatch(handlers, /function invitedNamePrefill/u);
});

test("invited name prefill splits like the web apply page", () => {
  assert.deepEqual(invitedNamePrefill("Айдана Осмонова"), { firstName: "Айдана", lastName: "Осмонова" });
  assert.deepEqual(invitedNamePrefill("  Айдана  "), { firstName: "Айдана", lastName: "" });
  assert.deepEqual(invitedNamePrefill("Мария   Дель  Росарио"), { firstName: "Мария", lastName: "Дель Росарио" });
  assert.equal(invitedNamePrefill(""), null);
  assert.equal(invitedNamePrefill("   "), null);
  assert.equal(invitedNamePrefill(null), null);
  assert.equal(invitedNamePrefill(undefined), null);
  assert.equal(invitedNamePrefill("а".repeat(61) + " " + "б".repeat(61)).firstName.length, 60);
  assert.equal(invitedNamePrefill("а".repeat(61) + " " + "б".repeat(61)).lastName.length, 60);
});
