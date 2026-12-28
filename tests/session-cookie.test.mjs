import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

import { SESSION_ONLY_COOKIE, sessionAwareCookieOptions } from "../src/lib/session-cookie.ts";
import { VIEW_AS_COOKIE } from "../src/lib/view-as.ts";

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// «Это моё устройство» (06.11.2026): без галочки cookie входа живут до закрытия браузера.
test("without the checkbox the sign-in cookies lose their lifetime, deletions stay deletions", () => {
  const options = { path: "/", sameSite: "lax", httpOnly: false, maxAge: 34_560_000, expires: new Date("2027-12-01T00:00:00Z") };
  assert.deepEqual(sessionAwareCookieOptions("token", options, false), options, "with the checkbox nothing changes");
  assert.deepEqual(sessionAwareCookieOptions("token", options, true), { path: "/", sameSite: "lax", httpOnly: false },
    "without it the cookie has no maxAge and no expires");
  const deletion = { path: "/", maxAge: 0 };
  assert.deepEqual(sessionAwareCookieOptions("", deletion, true), deletion, "sign-out still deletes the cookie");
  assert.deepEqual(sessionAwareCookieOptions("token", deletion, true), deletion, "maxAge 0 is a deletion");
});

test("the server client and the proxy use the same switch", () => {
  assert.equal(SESSION_ONLY_COOKIE, "evo_session_only");
  const server = source("src/lib/supabase/server.ts");
  assert.match(server, /settings\.sessionOnly \?\? cookieStore\.get\(SESSION_ONLY_COOKIE\)\?\.value === "1"/u);
  assert.match(server, /cookieStore\.set\(name, value, sessionAwareCookieOptions\(value, options, sessionOnly\)\)/u);
  const proxy = source("src/proxy.ts");
  assert.match(proxy, /request\.cookies\.get\(SESSION_ONLY_COOKIE\)\?\.value === "1"/u);
  assert.match(proxy, /response\.cookies\.set\(name, value, sessionAwareCookieOptions\(value, options, sessionOnly\)\)/u);
  const form = source("src/components/AuthForms.tsx");
  assert.match(form, /name="remember_device"\s+value="1"\s+defaultChecked/u, "the checkbox is on by default");
});

/** Действия входа с подменёнными cookie и базой. Клиент, созданный при cookie «Смотреть как», отвечает не за того. */
function signInHarness(jar) {
  const clients = [];
  const cookieStore = {
    get: (name) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    set: (name, value) => { jar.set(name, value); },
    delete: (name) => { jar.delete(name); },
  };
  const stubs = {
    "next/headers": { cookies: async () => cookieStore },
    "next/navigation": { redirect: (path) => { throw Object.assign(new Error("redirect"), { path }); } },
    "./fixed-role-policy": { canAdminSelectEffectiveRole: () => false },
    "./platform-auth": { ADMIN_ROLE_PREVIEW_COOKIE: "evo_admin_role_preview", resolvePlatformActor: async () => ({ status: "anonymous" }) },
    "./portal/consent-gate-rpc": { portalTargetAfterSignIn: async () => "/portal" },
    "./view-as": { VIEW_AS_COOKIE },
    "./session-cookie": { SESSION_ONLY_COOKIE },
    "./student-account-contract": { hasTemporaryPassword: () => false, NEW_PASSWORD_PATH: "/portal/new-password" },
    "./server/student-login": { resolveStudentLoginEmail: async () => ({ status: "not_found" }) },
    "./server/student-signup-runtime": { resumeStudentApplication: async () => "unverified" },
    "./server/student-invite-session-runtime": { createTrustedStudentInviteReceiptStore: () => ({}) },
    "./server/student-invite-session": { readVerifiedStudentInviteSession: async () => ({ status: "invalid" }) },
    "./supabase/student-portal-authority": { readVerifiedStudentPortalAuthority: async () => ({ status: "invalid" }) },
    "./supabase/platform-authority": {
      readVerifiedPlatformAuthority: async (client) => (client.viewing
        ? { status: "invalid" } : { status: "authenticated", authority: { systemRole: "admin" } }),
    },
    "./supabase/server": {
      createSupabaseServerClient: async (settings = {}) => {
        const viewing = jar.has(VIEW_AS_COOKIE);
        const answer = async () => (viewing ? { error: { name: "view_as_read_only" } } : { error: null });
        const client = {
          settings,
          viewing,
          auth: {
            signInWithPassword: answer,
            verifyOtp: answer,
            getClaims: async () => ({ data: { claims: { sub: "admin", email: "admin@example.test" } }, error: null }),
            signOut: async () => ({ error: null }),
          },
        };
        clients.push(client);
        return client;
      },
    },
  };
  const load = (path) => {
    const compiled = { exports: {} };
    const output = ts.transpileModule(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    new Function("require", "module", "exports", output)((name) => {
      if (!Object.hasOwn(stubs, name)) throw new Error(`Unexpected dependency: ${name}`);
      return stubs[name];
    }, compiled, compiled.exports);
    return compiled.exports;
  };
  const session = load("src/lib/staff-auth-actions.ts");
  const account = () => {
    stubs["./platform-auth"].resolvePlatformActor = async () => ({ status: "authenticated", actor: { email: "admin@example.test" } });
    return load("src/lib/staff-account-actions.ts");
  };
  const outcome = async (run) => {
    try {
      return await run();
    } catch (error) {
      if (typeof error?.path === "string") return { redirect: error.path };
      throw error;
    }
  };
  const signIn = (remember) => {
    const form = new FormData();
    form.set("email", "admin@example.test");
    form.set("password", "synthetic-password");
    if (remember) form.set("remember_device", "1");
    return outcome(() => session.loginStaffAction(null, form));
  };
  const acceptInvite = () => {
    const form = new FormData();
    form.set("token_hash", "a".repeat(56));
    form.set("type", "recovery");
    return outcome(() => account().acceptStaffAccountAction({ ready: false, email: "", error: "" }, form));
  };
  return { clients, signIn, acceptInvite, signOut: () => outcome(() => session.logoutStaffAction()) };
}

test("the checkbox decides whether the sign-in survives closing the browser; sign-out forgets it", async () => {
  const jar = new Map();
  const staff = signInHarness(jar);
  assert.deepEqual(await staff.signIn(false), { redirect: "/" });
  assert.equal(staff.clients.at(-1).settings.sessionOnly, true);
  assert.equal(jar.get(SESSION_ONLY_COOKIE), "1");
  assert.deepEqual(await staff.signIn(true), { redirect: "/" });
  assert.equal(staff.clients.at(-1).settings.sessionOnly, false);
  assert.equal(jar.has(SESSION_ONLY_COOKIE), false);
  await staff.signIn(false);
  assert.deepEqual(await staff.signOut(), { redirect: "/login" });
  assert.equal(jar.has(SESSION_ONLY_COOKIE), false);
});

test("a view-as cookie left from the previous session neither blocks the next sign-in nor survives it", async () => {
  const jar = new Map([[VIEW_AS_COOKIE, "a4900000-0000-4000-8000-000000000001"]]);
  const staff = signInHarness(jar);
  assert.deepEqual(await staff.signIn(true), { redirect: "/" });
  assert.equal(jar.has(VIEW_AS_COOKIE), false);
});

test("a leftover view-as cookie does not stop a staff recovery link either", async () => {
  const jar = new Map([[VIEW_AS_COOKIE, "a4900000-0000-4000-8000-000000000001"]]);
  assert.deepEqual(await signInHarness(jar).acceptInvite(), { ready: true, email: "admin@example.test", error: "" });
  assert.equal(jar.has(VIEW_AS_COOKIE), false);
});
