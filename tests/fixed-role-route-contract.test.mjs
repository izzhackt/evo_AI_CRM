import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";
import { NextRequest } from "next/server.js";

import {
  FIXED_ROLE_ROUTES,
  fixedRoleCanAccessRoute,
} from "../src/lib/fixed-role-policy.ts";
import {
  canonicalPlatformPageOrigin,
  platformAudienceForHost,
  platformAudienceHomeRoute,
  shouldRenderPlatformLogin,
  PRODUCTION_STAFF_ORIGIN,
  PRODUCTION_STUDENT_ORIGIN,
} from "../src/lib/platform-public-origin.ts";
import {
  isConnectedPlatformApi,
  isConnectedPlatformPage,
  isConnectedPlatformPrivateApi,
  isConnectedStudentAuthPage,
  isConnectedStudentPortalApi,
  isConnectedStudentPortalPage,
  isPublicStudentRegistrationApi,
  isRetiredPlatformRoute,
  platformHomeRoute,
} from "../src/lib/platform-route-contract.ts";
import { chromeWords } from "../src/lib/v3/wording.ts";

function source(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

async function loadBundledProxy() {
  const bundled = await build({
    entryPoints: [fileURLToPath(new URL("../src/proxy.ts", import.meta.url))],
    bundle: true, packages: "external", platform: "node", format: "cjs", write: false,
  });
  const loaded = { exports: {} };
  new Function("require", "module", "exports", bundled.outputFiles[0].text)(createRequire(import.meta.url), loaded, loaded.exports);
  return loaded.exports.proxy;
}

test("login POST reaches credential verification for every previous session and host", () => {
  for (const host of ["crm.evoadmissions.com", "app.evoadmissions.com", "localhost:3000", null]) {
    for (const session of ["staff", "student", "missing", "invalid", "unavailable", "authenticated_without_product"]) {
      assert.equal(shouldRenderPlatformLogin("POST", host, session, null), true, `${host}:${session}`);
    }
  }
});

test("login navigation permits opposite audience without changing same-audience or unknown-host redirects", () => {
  for (const method of ["GET", "HEAD"]) {
    assert.equal(shouldRenderPlatformLogin(method, "app.evoadmissions.com", "staff", null), true);
    assert.equal(shouldRenderPlatformLogin(method, "crm.evoadmissions.com", "student", null), true);
    assert.equal(shouldRenderPlatformLogin(method, "app.evoadmissions.com", "student", null), false);
    assert.equal(shouldRenderPlatformLogin(method, "crm.evoadmissions.com", "staff", null), false);
    for (const host of ["localhost:3000", "app.evoadmissions.com.attacker.invalid", null]) {
      for (const session of ["staff", "student"]) assert.equal(shouldRenderPlatformLogin(method, host, session, null), false);
    }
    for (const host of ["crm.evoadmissions.com", "app.evoadmissions.com", "localhost:3000", null]) {
      for (const session of ["missing", "invalid", "unavailable"]) {
        assert.equal(shouldRenderPlatformLogin(method, host, session, null), true);
      }
      assert.equal(shouldRenderPlatformLogin(method, host, "authenticated_without_product", null), false);
      assert.equal(shouldRenderPlatformLogin(method, host, "authenticated_without_product", "other"), false);
      for (const error of ["session_invalid", "auth_unavailable"]) {
        assert.equal(shouldRenderPlatformLogin(method, host, "authenticated_without_product", error), true);
        for (const session of ["staff", "student"]) {
          assert.equal(shouldRenderPlatformLogin(method, host, session, error),
            shouldRenderPlatformLogin(method, host, session, null));
        }
      }
    }
  }
  // This narrow change grants no new behavior to unrelated methods.
  assert.equal(shouldRenderPlatformLogin("PUT", "app.evoadmissions.com", "staff", null), false);
});

test("real proxy forwards exact login POST unchanged while rejecting cross-audience action routes", async () => {
  const proxy = await loadBundledProxy();
  for (const host of ["app.evoadmissions.com", "crm.evoadmissions.com", "localhost:3000"]) {
    for (const actionHeader of [null, "routing-boundary-only"]) {
      const headers = { host, origin: `https://${host}`, "x-forwarded-host": host,
        cookie: "routing-boundary-not-a-session=1", "content-type": "application/x-www-form-urlencoded" };
      if (actionHeader) headers["next-action"] = actionHeader;
      const request = new NextRequest(`https://${host}/login`, {
        method: "POST", headers, body: "routing-boundary-only=1",
      });
      const response = await proxy(request);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("x-middleware-next"), "1");
      assert.equal(response.headers.get("location"), null);
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      assert.ok(response.headers.get("x-request-id"));
      assert.equal(response.cookies.getAll().length, 0);
      for (const [name, value] of Object.entries(headers)) {
        assert.equal(request.headers.get(name), value);
        assert.equal(response.headers.get(`x-middleware-request-${name}`), value);
      }
      assert.equal(await request.text(), "routing-boundary-only=1");
      assert.equal(request.method, "POST");
    }
  }
  const denied = await proxy(new NextRequest("https://app.evoadmissions.com/auth/staff", {
    method: "POST", headers: { host: "app.evoadmissions.com" }, body: "routing-boundary-only=1",
  }));
  assert.equal(denied.status, 404);
  assert.equal(denied.headers.get("location"), null);
  for (const path of ["/login/foo", "/loginish"]) {
    const denied = await proxy(new NextRequest(`https://app.evoadmissions.com${path}`, {
      method: "POST", headers: { host: "app.evoadmissions.com" }, body: "routing-boundary-only=1",
    }));
    assert.notEqual(denied.headers.get("x-middleware-next"), "1", path);
  }
});

test("canonical audience hosts relocate only exact known pages, not API authority", () => {
  assert.equal(platformAudienceForHost("crm.evoadmissions.com"), "staff");
  assert.equal(platformAudienceForHost("app.evoadmissions.com"), "student");
  for (const host of [null, "", "127.0.0.1:3000", "evo-crm.203.0.113.10.sslip.io",
    "app.evoadmissions.com.attacker.invalid", "app.evoadmissions.com, crm.evoadmissions.com"]) {
    assert.equal(platformAudienceForHost(host), null);
    assert.equal(canonicalPlatformPageOrigin(host, "/portal"), null);
  }
  for (const path of ["/portal", "/portal/documents", "/portal/tests", "/auth/callback", "/auth/set-password", "/auth/account-pending"]) {
    assert.equal(canonicalPlatformPageOrigin("crm.evoadmissions.com", path), PRODUCTION_STUDENT_ORIGIN, path);
    assert.equal(canonicalPlatformPageOrigin("app.evoadmissions.com", path), null, path);
  }
  for (const path of ["/main", "/calendar", "/auth/staff", "/platform-pending", "/access-denied"]) {
    assert.equal(canonicalPlatformPageOrigin("app.evoadmissions.com", path), PRODUCTION_STAFF_ORIGIN, path);
    assert.equal(canonicalPlatformPageOrigin("crm.evoadmissions.com", path), null, path);
  }
  for (const host of ["crm.evoadmissions.com", "app.evoadmissions.com"]) {
    for (const path of ["/", "/login", "/api/health", "/api/portal/unknown", "/api/public/website-leads", "/portal/unknown", "//attacker.invalid"]) {
      assert.equal(canonicalPlatformPageOrigin(host, path), null, path);
    }
  }
});

test("verified actor home dispatch cannot loop Staff through the Student portal", () => {
  assert.equal(platformAudienceHomeRoute("app.evoadmissions.com", "staff", "/main"), "https://crm.evoadmissions.com/main");
  assert.equal(platformAudienceHomeRoute("crm.evoadmissions.com", "student", "/portal"), "https://app.evoadmissions.com/portal");
  assert.equal(platformAudienceHomeRoute("crm.evoadmissions.com", "student", "/auth/account-pending"), "https://app.evoadmissions.com/auth/account-pending");
  assert.equal(platformAudienceHomeRoute("app.evoadmissions.com", "student", "/portal"), "/portal");
  assert.equal(platformAudienceHomeRoute("crm.evoadmissions.com", "staff", "/calendar"), "/calendar");
  assert.equal(platformAudienceHomeRoute("127.0.0.1:31457", "staff", "/main"), "/main");
  assert.equal(platformAudienceHomeRoute("127.0.0.1:31457", "student", "/portal"), "/portal");
  assert.equal(new URL(platformAudienceHomeRoute("app.evoadmissions.com", "staff", "//attacker.invalid")).origin, PRODUCTION_STAFF_ORIGIN);
  const proxy = source("src/proxy.ts");
  assert.match(proxy, /canonicalPlatformPageOrigin\(request.headers.get\("host"\), path\)/u);
  assert.match(proxy, /if \(request.method !== "GET" && request.method !== "HEAD"\) return hiddenNotFound\(id\)/u);
  assert.match(proxy, /target.search = request.nextUrl.search/u);
  assert.match(proxy, /response.headers.set\("Referrer-Policy", "no-referrer"\)/u);
});

test("retired Student preview is absent on both audiences and hidden before authentication", () => {
  const id = "b6214cbe-6d08-4a33-86b4-cdf5cc6ca5e2";
  for (const path of [
    "/preview/student",
    "/preview/student/documents",
    "/preview/student/applications",
    "/preview/student/payments",
    "/preview/student/notifications",
    "/preview/student/universities",
    `/preview/student/universities/${id}`,
    "/preview/student/tests",
    "/preview/student/tests/english",
    "/preview/student/tests/career",
    "/preview/student/",
    "/preview/student//tests",
    "/preview/student/tests/english/submit",
    "/preview/student/universities/manage",
    `/preview/student/universities/${id}/edit`,
  ]) {
    assert.equal(isRetiredPlatformRoute(path), true, path);
    assert.equal(isConnectedPlatformPage(path), false, path);
    assert.equal(isConnectedStudentPortalPage(path), false, path);
    assert.equal(isConnectedStudentPortalApi(path, "POST"), false, path);
    for (const host of ["crm.evoadmissions.com", "app.evoadmissions.com"]) {
      assert.equal(canonicalPlatformPageOrigin(host, path), null, `${host}${path}`);
    }
  }
  for (const path of [
    "/preview", "/preview/student/", "/preview/Student", "/preview/student//tests",
    "/preview/student/profile", "/preview/student/documents/upload",
    "/preview/student/tests/history", "/preview/student/tests/english/submit",
    "/preview/student/universities/manage", "/preview/student/universities/not-an-id",
    `/preview/student/universities/${id}/edit`, "/portal/preview", "/api/preview/student",
  ]) {
    assert.equal(isConnectedPlatformPage(path), false, path);
  }
  assert.equal(isRetiredPlatformRoute("/preview/student-other"), false);
  const proxy = source("src/proxy.ts");
  const retiredCheck = proxy.indexOf("isRetiredPlatformRoute(path)");
  assert.ok(retiredCheck >= 0);
  assert.ok(retiredCheck < proxy.indexOf('canonicalPlatformPageOrigin(request.headers.get("host"), path)'));
  assert.ok(retiredCheck < proxy.indexOf("await liveSessionState("));
});

test("only the exact V3 pages enter the active staff page contract", () => {
  for (const path of [
    "/",
    "/login",
    "/auth/staff",
    "/access-denied",
    "/platform-pending",
    ...FIXED_ROLE_ROUTES,
  ]) {
    assert.equal(isConnectedPlatformPage(path), true, path);
  }

  for (const path of [
    "/unknown",
    "/main/child",
    "//main",
    "/Profile",
  ]) {
    assert.equal(isConnectedPlatformPage(path), false, path);
  }
});

test("university template workspace is an exact staff page, never Student or preview", () => {
  const id = "b6214cbe-6d08-4a33-86b4-cdf5cc6ca5e2";
  assert.equal(isConnectedPlatformPage(`/universities/${id}/forms`), true);
  assert.equal(isConnectedStudentPortalPage(`/universities/${id}/forms`), false);
  for (const path of [`/universities/${id}/forms/`, `/universities/${id}/forms/edit`,
    "/universities/invalid/forms", `/portal/universities/${id}/forms`, `/preview/student/universities/${id}/forms`]) {
    assert.equal(isConnectedPlatformPage(path), false, path);
    assert.equal(isConnectedStudentPortalPage(path), false, path);
  }
});

test("the active V3 route policy exposes each exact presentation interface", () => {
  for (const role of ["admin", "sales", "admissions"]) {
    assert.equal(fixedRoleCanAccessRoute(role, "/inbox"), true, role);
    assert.equal(fixedRoleCanAccessRoute(role, "/profile"), true, role);
  }

  for (const route of ["/main", "/pipeline"]) {
    assert.equal(fixedRoleCanAccessRoute("admin", route), true, route);
    assert.equal(fixedRoleCanAccessRoute("sales", route), true, route);
  }
  // «Мой день» gives admissions its own /main dashboard; pipeline stays sales-only.
  assert.equal(fixedRoleCanAccessRoute("admissions", "/main"), true);
  assert.equal(fixedRoleCanAccessRoute("admissions", "/pipeline"), false);

  assert.equal(fixedRoleCanAccessRoute("admin", "/calendar"), true);
  assert.equal(fixedRoleCanAccessRoute("admissions", "/calendar"), true);
  assert.equal(fixedRoleCanAccessRoute("sales", "/calendar"), false);

  for (const role of ["admin", "sales", "admissions"]) {
    assert.equal(fixedRoleCanAccessRoute(role, "/knowledge"), role === "admin", role);
  }

  assert.equal(fixedRoleCanAccessRoute("admin", "/settings"), true);
  assert.equal(fixedRoleCanAccessRoute("sales", "/settings"), false);
  assert.equal(fixedRoleCanAccessRoute("admissions", "/settings"), false);

  // «Заявки» (unified workflow S1, replacing the retired /admissions-requests)
  // are the admin's only since the owner decision of 28.12.2026 («чисто чтобы
  // admin мог это видеть»): until then sales.read opened them.
  assert.equal(fixedRoleCanAccessRoute("admin", "/requests"), true);
  assert.equal(fixedRoleCanAccessRoute("sales", "/requests"), false);
  assert.equal(fixedRoleCanAccessRoute("admissions", "/requests"), false);
});

test("the retired /admissions-requests route stays connected for old links but leaves the fixed-role capability contract", () => {
  // "keep the route so old links work" (unified workflow S1): the page itself
  // is an unconditional redirect to /requests and no longer needs its own
  // FixedRoleRoute/capability entry — isConnectedPlatformPage covers the
  // proxy allowlist, which is the only gate that still matters for it.
  assert.equal(isConnectedPlatformPage("/admissions-requests"), true);
  assert.equal(FIXED_ROLE_ROUTES.includes("/admissions-requests"), false);
  assert.equal(FIXED_ROLE_ROUTES.includes("/requests"), true);
});

test("the client contract page is connected next to the client card, and only there", () => {
  assert.equal(isConnectedPlatformPage("/profile/contract"), true);
  for (const path of ["/profile/contract/", "/profile/contracts", "/profile/contract/extra", "/portal/profile/contract"]) {
    assert.equal(isConnectedPlatformPage(path), false, path);
  }
  assert.equal(isConnectedStudentPortalPage("/profile/contract"), false);
});

test("university routes admit only catalogue, management and bounded detail paths", () => {
  const id = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  for (const path of ["/universities", "/universities/manage", "/universities/cities", "/universities/rates", `/universities/${id}`, "/portal/universities", `/portal/universities/${id}`]) {
    assert.equal(isConnectedPlatformPage(path), true, path);
  }
  for (const path of ["/universities/manage/extra", "/universities/cities/hangzhou", "/universities/rates/CNY", "/portal/universities/manage", "/universities/not-an-id", `/portal/universities/${id}/edit`]) {
    assert.equal(isConnectedPlatformPage(path), false, path);
  }
  assert.equal(isConnectedStudentPortalPage(`/portal/universities/${id}`), true);
  assert.equal(isConnectedStudentPortalPage("/universities/manage"), false);
  assert.equal(isConnectedStudentPortalPage("/universities/cities"), false);
  // S3: страна и город каталога; что страна из шести и город опубликован, решает страница.
  for (const path of ["/portal/universities/country/cn", "/portal/universities/country/cn/shanghai", "/portal/universities/country/my/kuala-lumpur"]) {
    assert.equal(isConnectedStudentPortalPage(path), true, path);
  }
  for (const path of ["/portal/universities/country", "/portal/universities/country/CN", "/portal/universities/country/chn",
    "/portal/universities/country/cn/", "/portal/universities/country/cn/Shanghai", "/portal/universities/country/cn/shanghai/x",
    "/portal/universities/country/cn/-a", "/portal/universities/country/cn/a"]) {
    assert.equal(isConnectedStudentPortalPage(path), false, path);
  }
});

test("program preparation detail connects only a bounded Student page, never new APIs or descendants", () => {
  const id = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const path = `/portal/preparations/${id}`;
  assert.equal(isConnectedStudentPortalPage(path), true);
  assert.equal(isConnectedPlatformPage(path), true);
  assert.equal(isConnectedStudentAuthPage(path), false);
  for (const invalid of ["/portal/preparations", "/portal/preparations/new", `${path}/edit`,
    `/portal/preparations/${id}/documents`, `/preparations/${id}`]) {
    assert.equal(isConnectedStudentPortalPage(invalid), false, invalid);
    assert.equal(isConnectedPlatformPage(invalid), false, invalid);
  }
  assert.equal(isConnectedStudentPortalApi(`/api/portal/preparations/${id}`, "POST"), false);
});

test("Student Portal and auth-only routes are exact and disjoint from tombstones", () => {
  assert.equal(isConnectedStudentAuthPage("/auth/staff"), false);
  assert.equal(isConnectedStudentPortalPage("/auth/staff"), false);
  assert.equal(isConnectedPlatformPage("/auth/staff/extra"), false);
  const portalRoutes = [
    "/portal",
    // PORT-9c: «Главная» кабинета.
    "/portal/home",
    "/portal/documents",
    "/portal/applications",
    "/portal/payments",
    "/portal/notifications",
    "/portal/tests",
    "/portal/tests/english",
    "/portal/tests/career",
    // Подключены релизом d1b64849 (миграции 195/196): экраны существуют,
    // но не были внесены в allowlist прокси — этот hotfix закрывает разрыв.
    "/portal/favorites",
    "/portal/profile",
    "/portal/english",
    "/portal/english/review",
    // S5.1: CSCA (миграции 285, 286).
    "/portal/csca",
    "/portal/csca/math/review",
    "/portal/csca/math/progress",
    "/portal/chinese",
    "/portal/professions",
    // PORT-5c: сообщения по делу (assisted; граница — RPC миграции 200).
    "/portal/messages",
  ];
  const authRoutes = [
    "/auth/callback",
    "/auth/set-password",
    "/auth/account-pending",
    "/auth/forgot-password",
    "/auth/reset-password",
  ];

  for (const path of portalRoutes) {
    assert.equal(isConnectedStudentPortalPage(path), true, path);
    assert.equal(isConnectedStudentAuthPage(path), false, path);
    assert.equal(isConnectedPlatformPage(path), true, path);
    assert.equal(isRetiredPlatformRoute(path), false, path);
  }
  for (const path of authRoutes) {
    assert.equal(isConnectedStudentAuthPage(path), true, path);
    assert.equal(isConnectedStudentPortalPage(path), false, path);
    assert.equal(isConnectedPlatformPage(path), true, path);
    assert.equal(isRetiredPlatformRoute(path), false, path);
  }
  // PORT-4c: uuid-детали урока и профессии — ровно один сегмент-id.
  const detailId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  for (const path of [
    `/portal/english/lesson/${detailId}`,
    `/portal/professions/${detailId}`,
    `/portal/csca/math/lesson/${detailId}`,
    `/portal/csca/math/test/${detailId}`,
  ]) {
    assert.equal(isConnectedStudentPortalPage(path), true, path);
    assert.equal(isConnectedPlatformPage(path), true, path);
  }

  for (const path of [
    "/portal/",
    "/portal/profile/child",
    "/portal/documents/child",
    "/portal/tests/unknown",
    "/portal/tests/english/child",
    "/portal/english/lesson/not-an-id",
    `/portal/english/lesson/${detailId}/child`,
    "/portal/csca/math",
    "/portal/csca/math/lesson/not-an-id",
    `/portal/csca/math/test/${detailId}/child`,
    "/portal/professions/not-an-id",
    `/portal/professions/${detailId}/edit`,
    "/portal/messages/child",
    "/auth/callback/",
    "/auth/set-password/child",
    "/auth/unknown",
  ]) {
    assert.equal(isConnectedStudentPortalPage(path), false, path);
    assert.equal(isConnectedStudentAuthPage(path), false, path);
    assert.equal(isConnectedPlatformPage(path), false, path);
  }
});

test("root and V3 entry share the exact role-home policy", () => {
  assert.equal(platformHomeRoute({ systemRole: "admin", presentationRole: "admin" === "admin" ? null : "admin", permissionKeys: [] }), "/main");
  assert.equal(platformHomeRoute({ systemRole: "admin", presentationRole: "sales" === "admin" ? null : "sales", permissionKeys: [] }), "/main");
  assert.equal(platformHomeRoute({ systemRole: "admin", presentationRole: "admissions" === "admin" ? null : "admissions", permissionKeys: [] }), "/main");

  // `/v3` no longer has a page: next.config.ts redirects it to `/`, which resolves the home route.
  for (const path of ["src/app/page.tsx"]) {
    const entry = source(path);
    assert.match(entry, /staffHomeRoute\(actor\)/, path);
    assert.doesNotMatch(entry, /\/sales|\/clients/, path);
  }
});

test("V3 pages guard presentation access before loading their workspace", () => {
  const pageRoutes = new Map([
    ["main", "/main"],
    ["pipeline", "/pipeline"],
    ["inbox", "/inbox"],
    ["calendar", "/calendar"],
    ["knowledge", "/knowledge"],
    ["settings", "/settings"],
  ]);

  for (const [page, route] of pageRoutes) {
    const pageSource = source(`src/app/(staff)/${page}/page.tsx`);
    assert.match(
      pageSource,
      new RegExp(`requireV3PageActor\\(\"${route.replaceAll("/", "\\/")}\"\\)`),
      route,
    );
  }

  const pipeline = source("src/app/(staff)/pipeline/page.tsx");
  assert.doesNotMatch(pipeline, /actorRole=\{actor\.authorityRole\}/);

  const guards = source("src/lib/platform-guards.ts");
  assert.match(
    guards,
    /staffCanAccessRoute\(actor, route\)/,
  );
  assert.match(guards, /staffCan\(actor, capability\)/);
});

test("access denial is a V3 surface and recovers only through active routes", () => {
  const denied = source("src/app/(staff)/access-denied/page.tsx");
  assert.match(denied, /requirePlatformStaffActor\(\)/);
  assert.match(denied, /staffCanAccessRoute\(actor/);
  assert.match(denied, /staffHomeRoute\(actor\)/);
  assert.doesNotMatch(denied, /@\/lib\/auth|@\/lib\/domain|ROLE_HOME_ROUTE/);
});

test("retired staff roots are hidden tombstones before auth", () => {
  for (const root of [
    "/dashboard",
    "/sales",
    "/clients",
    "/applications",
    "/visa",
    "/portal/legacy",
    "/calls",
    "/chat",
    "/whatsapp",
    "/notifications",
    "/reports",
  ]) {
    assert.equal(isConnectedPlatformPage(root), false, root);
    assert.equal(isRetiredPlatformRoute(root), true, root);
    assert.equal(isRetiredPlatformRoute(`${root}/anything`), true, root);
  }

  // `/documents`, `/finance`, `/tasks`, `/settings` are live staff pages since #1328: the exact path is connected,
  // everything below it is still a hidden tombstone.
  for (const root of ["/documents", "/finance", "/tasks", "/settings"]) {
    assert.equal(isConnectedPlatformPage(root), true, root);
    assert.equal(isRetiredPlatformRoute(root), false, root);
    assert.equal(isConnectedPlatformPage(`${root}/anything`), false, root);
    assert.equal(isRetiredPlatformRoute(`${root}/anything`), true, root);
  }

  const proxy = source("src/proxy.ts");
  const tombstone = proxy.indexOf("isRetiredPlatformRoute(path)");
  const routeBlock = proxy.indexOf(
    "if (!isConnectedPlatformPage(path) && !isConnectedPlatformApi(path))",
  );
  const liveSession = proxy.indexOf(
    "const session = await liveSessionState(request, requestHeaders)",
  );
  assert.ok(tombstone >= 0 && tombstone < routeBlock);
  assert.ok(routeBlock < liveSession);
});

test("only the exact canonical audit export enters the browser API contract", () => {
  assert.equal(isConnectedPlatformApi("/api/platform-audit/export"), true);
  assert.equal(isConnectedPlatformPrivateApi("/api/platform-audit/export"), false);
  for (const path of [
    "/api/platform-audit/export/",
    "/api/platform-audit/export.csv",
    "/api/platform-audit",
  ]) {
    assert.equal(isConnectedPlatformApi(path), false, path);
  }
});

test("only exact private document and company-file APIs are connected", () => {
  const documentSlotId = "10000000-0000-4000-8000-000000000001";
  const documentVersionId = "20000000-0000-4000-8000-000000000002";
  const companyFileId = "30000000-0000-4000-8000-000000000003";
  const companyVersionId = "40000000-0000-4000-8000-000000000004";

  for (const path of [
    `/api/v2/document-slots/${documentSlotId}/versions`,
    `/api/v2/document-versions/${documentVersionId}/download`,
    `/api/v3/company-files/${companyFileId}/versions`,
    `/api/v3/company-file-versions/${companyVersionId}/download`,
  ]) {
    assert.equal(isConnectedPlatformApi(path), true, path);
  }

  for (const path of [
    "/api/v2/documents",
    "/api/v2/document-slots/not-a-uuid/versions",
    `/api/v2/document-slots/${documentSlotId}/versions/`,
    "/api/v3/company-files",
    "/api/v3/company-files/not-a-uuid/versions",
    `/api/v3/company-file-versions/${companyVersionId}/download/`,
  ]) {
    assert.equal(isConnectedPlatformApi(path), false, path);
  }
});

test("retired transient Student Profile export is not an active API", () => {
  const path = "/api/v3/student-cases/10000000-0000-4000-8000-000000000001/profile-exports";
  assert.equal(isConnectedPlatformApi(path), false);
  assert.equal(isConnectedPlatformPrivateApi(path), false);
  assert.equal(isConnectedStudentPortalApi(path, "POST"), false);
  assert.equal(isConnectedPlatformApi(`${path}/`), false);
  assert.equal(isConnectedPlatformApi("/api/v3/student-cases/not-a-uuid/profile-exports"), false);
  assert.equal(isConnectedPlatformApi("/api/v3/student-cases"), false);
});

test("saved document artifacts use exact staff case and artifact routes, never Student APIs", () => {
  const root = "/api/v3/student-cases/10000000-0000-4000-8000-000000000001/document-exports";
  const artifact = "20000000-0000-4000-8000-000000000002";
  for (const path of [root, `${root}/${artifact}/download`, `${root}/${artifact}/reconcile`]) {
    assert.equal(isConnectedPlatformApi(path), true, path);
    assert.equal(isConnectedPlatformPrivateApi(path), false, path);
    for (const method of ["GET", "POST"]) assert.equal(isConnectedStudentPortalApi(path, method), false, path);
    assert.equal(isConnectedPlatformApi(`${path}/`), false);
  }
  for (const path of [`${root}/all`, `${root}/${artifact}`, `${root}/${artifact}/delete`, `${root}/invalid/download`,
    "/api/v3/student-cases/invalid/document-exports"]) assert.equal(isConnectedPlatformApi(path), false, path);
});

test("Student document APIs admit only the exact path and HTTP method", () => {
  const documentSlotId = "10000000-0000-4000-8000-000000000001";
  const documentVersionId = "20000000-0000-4000-8000-000000000002";

  assert.equal(
    isConnectedStudentPortalApi(
      `/api/portal/document-slots/${documentSlotId}/versions`,
      "POST",
    ),
    true,
  );
  assert.equal(
    isConnectedStudentPortalApi(
      `/api/portal/document-versions/${documentVersionId}/download`,
      "GET",
    ),
    true,
  );

  for (const [path, method] of [
    [`/api/portal/document-slots/${documentSlotId}/versions`, "GET"],
    [`/api/portal/document-versions/${documentVersionId}/download`, "POST"],
    [`/api/portal/document-slots/${documentSlotId}/versions/`, "POST"],
    ["/api/portal/document-slots/not-a-uuid/versions", "POST"],
    ["/api/portal/document-versions/00000000-0000-0000-0000-000000000000/download", "GET"],
    [`/api/portal/document-versions/${documentVersionId}/download/child`, "GET"],
  ]) {
    assert.equal(isConnectedStudentPortalApi(path, method), false, `${method} ${path}`);
  }

  const proxy = source("src/proxy.ts");
  const studentApiBranch = proxy.indexOf("if (studentPortalApi)");
  const genericStaffApiDenial = proxy.indexOf('if (session.state !== "staff")');
  assert.ok(studentApiBranch >= 0 && studentApiBranch < genericStaffApiDenial);
  const studentOnlyBranch = proxy.slice(studentApiBranch, genericStaffApiDenial);
  assert.match(studentOnlyBranch, /session\.state === "student"/u);
  assert.match(
    studentOnlyBranch,
    /NextResponse\.json\(\{ error: "forbidden" \}, \{ status: 403 \}\)/u,
  );
});

test("PORT-9a intake routes admit only their exact path and method", () => {
  // Bearer invite acceptance rides the existing student-API pass-through.
  assert.equal(isConnectedStudentPortalApi("/api/portal/invite-acceptance", "POST"), true);
  for (const [path, method] of [
    ["/api/portal/invite-acceptance", "GET"],
    ["/api/portal/invite-acceptance/", "POST"],
    ["/api/portal/invite-acceptance/child", "POST"],
    ["/API/portal/invite-acceptance", "POST"],
  ]) {
    assert.equal(isConnectedStudentPortalApi(path, method), false, `${method} ${path}`);
  }

  // The anonymous registration intake is its own public predicate, never a
  // connected student API (no bearer precedence, no cookie session branch).
  assert.equal(isPublicStudentRegistrationApi("/api/portal/registration", "POST"), true);
  assert.equal(isConnectedStudentPortalApi("/api/portal/registration", "POST"), false);
  assert.equal(isPublicStudentRegistrationApi("/api/portal/password-recovery", "POST"), true);
  assert.equal(isConnectedStudentPortalApi("/api/portal/password-recovery", "POST"), false);
  for (const [path, method] of [
    ["/api/portal/password-recovery", "GET"],
    ["/api/portal/password-recovery/", "POST"],
    ["/api/portal/password-recovery/child", "POST"],
  ]) {
    assert.equal(isPublicStudentRegistrationApi(path, method), false, `${method} ${path}`);
  }
  for (const [path, method] of [
    ["/api/portal/registration", "GET"],
    ["/api/portal/registration/", "POST"],
    ["/api/portal/registration/child", "POST"],
    ["/apply", "POST"],
  ]) {
    assert.equal(isPublicStudentRegistrationApi(path, method), false, `${method} ${path}`);
  }

  // Проверка личной ссылки (приложение, G11): ровно этот путь и только POST, не подключённый студенческий API.
  assert.equal(isPublicStudentRegistrationApi("/api/portal/registration/link-check", "POST"), true);
  assert.equal(isConnectedStudentPortalApi("/api/portal/registration/link-check", "POST"), false);
  for (const [path, method] of [
    ["/api/portal/registration/link-check", "GET"],
    ["/api/portal/registration/link-check", "PUT"],
    ["/api/portal/registration/link-check", "DELETE"],
    ["/api/portal/registration/link-check/", "POST"],
    ["/api/portal/registration/link-check/child", "POST"],
    ["/api/portal/registration/link-check?invite=x", "POST"],
    ["/API/portal/registration/link-check", "POST"],
    ["/api/portal/registration/linkcheck", "POST"],
  ]) {
    assert.equal(isPublicStudentRegistrationApi(path, method), false, `${method} ${path}`);
  }

  // Proxy pins: the registration pass-through exists exactly once and runs
  // BEFORE the canonical-origin redirect and every session gate; it never
  // introduces a second Authorization check (PORT-8a pin stays intact).
  const proxy = source("src/proxy.ts");
  assert.equal(proxy.split("isPublicStudentRegistrationApi(path, request.method)").length, 2);
  const registrationBranch = proxy.indexOf("isPublicStudentRegistrationApi(path, request.method)");
  const canonicalOriginGate = proxy.indexOf("const canonicalOrigin = canonicalPlatformPageOrigin(");
  const cookieSessionGate = proxy.indexOf(
    "const session = await liveSessionState(request, requestHeaders);",
  );
  assert.ok(registrationBranch >= 0 && canonicalOriginGate >= 0 && cookieSessionGate >= 0);
  assert.ok(registrationBranch < canonicalOriginGate);
  assert.ok(registrationBranch < cookieSessionGate);
});

test("only the canonical WhatsApp inbound and private recovery routes enter the contract", () => {
  assert.equal(isConnectedPlatformApi("/api/v2/whatsapp/inbound"), true);
  assert.equal(
    isConnectedPlatformApi("/api/internal/platform-messaging/waha/work"),
    true,
  );

  for (const path of [
    "/api/v2/whatsapp/inbound/",
    "/api/internal/platform-messaging/waha/events",
    "/api/internal/platform-messaging/waha/work/",
    "/api/internal/lead-agent/whatsapp",
    "/api/webhooks/waha",
    "/api/webhooks/whatsapp",
  ]) {
    assert.equal(isConnectedPlatformApi(path), false, path);
  }
});

test("the telephony intake route is one exact private service route; the retired telephony paths stay hidden", async () => {
  const intake = "/api/v2/telephony/beeline/inbound";
  assert.equal(isConnectedPlatformPrivateApi(intake), true);
  assert.equal(isConnectedPlatformApi(intake), true);
  assert.equal(isRetiredPlatformRoute(intake), false);
  const nearMisses = [
    `${intake}/`,
    `${intake}/child`,
    "/API/v2/telephony/beeline/inbound",
    "/api/v2/telephony",
    "/api/v2/telephony/beeline",
    "/api/v2/telephony/beeline/",
    "/api/v2/telephony/beeline/inbound.json",
    "/api/v2/telephony/beeline/other",
    "/api/v3/telephony/beeline/inbound",
    "/api/internal/telephony/beeline/inbound",
    "/api/webhooks/telephony",
    "/api/v2/telephony/beeline/inbound%2f",
  ];
  for (const path of nearMisses) {
    assert.equal(isConnectedPlatformPrivateApi(path), false, path);
    assert.equal(isConnectedPlatformApi(path), false, path);
  }
  // The old telephony paths remain the hidden 404 of P6B.
  for (const retired of ["/api/webhooks/telephony", "/api/webhooks/telephony/x", "/calls", "/calls/1"]) {
    assert.equal(isRetiredPlatformRoute(retired), true, retired);
  }

  // The real proxy lets the PBX through without any session or cookie, for every
  // method (the handler answers 405 itself), and refuses the near misses.
  const proxy = await loadBundledProxy();
  const request = (path, method) => new NextRequest(`https://crm.evoadmissions.com${path}`, {
    method, headers: { host: "crm.evoadmissions.com" },
    ...(method === "POST" ? { body: "cmd=contact", headers: { host: "crm.evoadmissions.com", "content-type": "application/x-www-form-urlencoded" } } : {}),
  });
  for (const method of ["POST", "GET", "PUT", "DELETE", "OPTIONS"]) {
    const response = await proxy(request(intake, method));
    assert.equal(response.status, 200, method);
    assert.equal(response.headers.get("x-middleware-next"), "1", method);
    assert.equal(response.cookies.getAll().length, 0, method);
  }
  for (const path of nearMisses.filter((value) => value.startsWith("/api/v2/") || value.startsWith("/api/v3/"))) {
    const response = await proxy(request(path, "POST"));
    assert.notEqual(response.headers.get("x-middleware-next"), "1", path);
  }
  const retired = await proxy(request("/api/webhooks/telephony", "POST"));
  assert.equal(retired.status, 404);
  assert.notEqual(retired.headers.get("x-middleware-next"), "1");
});

test("proxy hands a present-Authorization student document request to its fail-closed handler", () => {
  const proxy = source("src/proxy.ts");

  // PORT-8a (ADR 0030 «Решение» п. 2): the bearer pass-through exists exactly
  // once, is scoped to the two connected student document APIs, and returns
  // straight to the handler without running the cookie session gate.
  const passThroughPattern =
    /if \(studentPortalApi && request\.headers\.has\("authorization"\)\) \{[^{}]*return setResponseHeaders\(nextResponse\(requestHeaders\), id\);\s*\}/u;
  assert.match(proxy, passThroughPattern);
  assert.equal(proxy.split('request.headers.has("authorization")').length, 2);

  const bearerBranch = proxy.search(passThroughPattern);
  const cookieSessionGate = proxy.indexOf(
    "const session = await liveSessionState(request, requestHeaders);",
  );
  const studentApiCookieBranch = proxy.indexOf("if (studentPortalApi)");
  assert.ok(cookieSessionGate >= 0);
  assert.ok(
    bearerBranch >= 0 && bearerBranch < cookieSessionGate,
    "a present Authorization header must never reach the cookie session gate",
  );
  assert.ok(
    studentApiCookieBranch > cookieSessionGate,
    "requests without the header keep the unchanged cookie gate",
  );
});


test("canonical knowledge search crosses the staff proxy only at its exact endpoint", () => {
  assert.equal(isConnectedPlatformApi("/api/v3/knowledge/search-canonical"), true);
  assert.equal(isConnectedPlatformApi("/api/v3/knowledge/home"), true, "the numbers of the knowledge start page (migration 494)");
  for (const path of ["/api/v3/knowledge/search-canonical/", "/api/v3/knowledge/search-canonical/extra", "/api/v3/knowledge/search-other", "/api/v3/knowledge/home/", "/api/v3/knowledge/home/extra", "/api/v3/knowledge/homes"]) {
    assert.equal(isConnectedPlatformApi(path), false, path);
  }
});


test("receipt routes use exact handler UUIDs and remain staff-cookie routes", () => {
  const caseId = "10000000-0000-4000-8000-000000000001";
  const paths = (id) => [
    `/api/v2/payment-receipts/${id}`,
    `/api/v2/payment-receipt-files/${caseId}/${id}/download`,
    `/api/v2/payment-receipt-files/${id}/${caseId}/download`,
  ];
  for (const version of [1, 2, 3, 4, 5]) {
    const id = `ABCDEF00-0000-${version}000-A000-000000000002`;
    for (const path of paths(id)) {
      assert.equal(isConnectedPlatformApi(path), true, path);
      assert.equal(isConnectedPlatformPrivateApi(path), false, path);
      for (const method of ["GET", "POST"]) {
        assert.equal(isConnectedStudentPortalApi(path, method), false, path);
        assert.equal(isPublicStudentRegistrationApi(path, method), false, path);
      }
      for (const suffix of ["/", "/extra"]) assert.equal(isConnectedPlatformApi(path + suffix), false);
    }
  }
  for (const id of ["not-a-uuid", "00000000-0000-0000-0000-000000000000",
    "10000000-0000-7000-8000-000000000001", "10000000-0000-4000-7000-000000000001",
    caseId + "%2Fextra"]) {
    for (const path of paths(id)) assert.equal(isConnectedPlatformApi(path), false, path);
  }
  for (const path of ["/api/v2/payment-receipts", "/api/v2/payment-receipt-files",
    `/api/v2/payment-receipt-files/${caseId}/download`]) {
    assert.equal(isConnectedPlatformApi(path), false, path);
  }
});

test("sales report receipt routes (499) use exact UUIDs and remain staff-cookie routes", () => {
  const recordId = "10000000-0000-4000-8000-000000000001";
  const receiptId = "20000000-0000-4000-8000-000000000002";
  const paths = [`/api/v3/sales-register-receipts/${recordId}`, `/api/v3/sales-register-receipts/${recordId}/${receiptId}/download`];
  for (const path of paths) {
    assert.equal(isConnectedPlatformApi(path), true, path);
    assert.equal(isConnectedPlatformPrivateApi(path), false, path);
    for (const method of ["GET", "POST"]) {
      assert.equal(isConnectedStudentPortalApi(path, method), false, path);
      assert.equal(isPublicStudentRegistrationApi(path, method), false, path);
    }
    for (const suffix of ["/", "/extra"]) assert.equal(isConnectedPlatformApi(path + suffix), false, path + suffix);
  }
  for (const path of ["/api/v3/sales-register-receipts", "/api/v3/sales-register-receipts/not-a-uuid",
    `/api/v3/sales-register-receipts/${recordId}/${receiptId}`, `/api/v3/sales-register-receipts/${recordId}/download`]) {
    assert.equal(isConnectedPlatformApi(path), false, path);
  }
});

const STAFF_API_ID = "10000000-0000-4000-8000-000000000001";
const STAFF_API_CASE_ID = "20000000-0000-4000-8000-000000000002";
// Browser APIs connected after #1157 (chat refresh/older page) and the older
// chat-media and contract-file routes that had never been connected.
const staffCookieApiPaths = (id) => [
  `/api/v3/inbox/conversations/${id}/messages`,
  `/api/v3/communication-media/${id}`,
  `/api/v2/case-contract-files/${id}`,
  `/api/v2/case-contract-files/${STAFF_API_CASE_ID}/${id}/download`,
  `/api/v2/case-contract-files/${id}/${STAFF_API_CASE_ID}/download`,
  `/api/v3/team-chat-attachments/${id}`,
  `/api/v3/quick-replies/files/${id}`,
];
const STAFF_API_NEAR_MISS_PATHS = [
  "/api/v3/inbox",
  "/api/v3/inbox/",
  "/api/v3/inbox/pulse/",
  "/api/v3/inbox/presence/",
  "/api/v3/inbox/presence/extra",
  "/api/v3/inbox/pulse/extra",
  "/api/v3/inbox/pulses",
  "/api/v3/inbox/pulse.json",
  "/api/v3/inbox/conversations",
  `/api/v3/inbox/conversations/${STAFF_API_ID}`,
  `/api/v3/inbox/conversations/${STAFF_API_ID}/messages/`,
  `/api/v3/inbox/conversations/${STAFF_API_ID}/messages/extra`,
  `/api/v3/inbox/conversations/${STAFF_API_ID}/send`,
  `/api/v3/inbox/conversations/${STAFF_API_ID}/attempts`,
  `/api/v3/inbox/conversations/${STAFF_API_ID}/${STAFF_API_ID}/messages`,
  "/api/v3/team-chat-attachments/",
  "/api/v3/quick-replies",
  "/api/v3/contract/",
  "/api/v3/contracts",
  `/api/v3/contract/${STAFF_API_ID}`,
  "/api/v3/quick-replies/files/",
  `/api/v3/quick-replies/files/${STAFF_API_ID}/download`,
  `/api/v3/team-chat-attachments/${STAFF_API_ID}/`,
  `/api/v3/team-chat-attachments/${STAFF_API_ID}/download`,
  "/api/v3/communication-media",
  "/api/v3/communication-media/",
  `/api/v3/communication-media/${STAFF_API_ID}/`,
  `/api/v3/communication-media/${STAFF_API_ID}/download`,
  `/api/v3/communication-media/${STAFF_API_ID}/${STAFF_API_ID}`,
  "/api/v2/case-contract-files",
  "/api/v2/case-contract-files/",
  `/api/v2/case-contract-files/${STAFF_API_ID}/`,
  `/api/v2/case-contract-files/${STAFF_API_ID}/download`,
  `/api/v2/case-contract-files/${STAFF_API_CASE_ID}/${STAFF_API_ID}`,
  `/api/v2/case-contract-files/${STAFF_API_CASE_ID}/${STAFF_API_ID}/download/`,
  `/api/v2/case-contract-files/${STAFF_API_CASE_ID}/${STAFF_API_ID}/download/extra`,
  `/api/v2/case-contract-files/${STAFF_API_CASE_ID}/${STAFF_API_ID}/upload`,
  ...[
    "not-a-uuid",
    "00000000-0000-0000-0000-000000000000",
    "10000000-0000-7000-8000-000000000001",
    "10000000-0000-4000-7000-000000000001",
    `${STAFF_API_ID}%2Fextra`,
  ].flatMap(staffCookieApiPaths),
];

test("chat, chat-media and contract-file APIs are exact staff-cookie routes", () => {
  const connected = ["/api/v3/inbox/pulse", "/api/v3/inbox/presence", "/api/v3/team-chat-attachments", "/api/v3/quick-replies/files", "/api/v3/contract", ...staffCookieApiPaths(STAFF_API_ID)];
  for (const version of [1, 2, 3, 4, 5]) {
    connected.push(...staffCookieApiPaths(`ABCDEF00-0000-${version}000-A000-000000000002`));
  }
  for (const path of connected) {
    assert.equal(isConnectedPlatformApi(path), true, path);
    assert.equal(isConnectedPlatformPrivateApi(path), false, path);
    assert.equal(isConnectedPlatformPage(path), false, path);
    assert.equal(isRetiredPlatformRoute(path), false, path);
    for (const method of ["GET", "HEAD", "POST"]) {
      assert.equal(isConnectedStudentPortalApi(path, method), false, `${method} ${path}`);
      assert.equal(isPublicStudentRegistrationApi(path, method), false, `${method} ${path}`);
    }
  }
  for (const path of STAFF_API_NEAR_MISS_PATHS) {
    assert.equal(isConnectedPlatformApi(path), false, path);
  }
});

test("real proxy sends chat, chat-media and contract-file APIs through the staff session gate and blocks near misses", async () => {
  const proxy = await loadBundledProxy();
  const saved = {
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    key: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  };
  // Routing-boundary values only: without a session cookie the Auth client
  // answers «missing» locally, so no network request is made.
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:45421";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_routing-boundary-only";
  const request = (path, method = "GET") => new NextRequest(`https://crm.evoadmissions.com${path}`, {
    method, headers: { host: "crm.evoadmissions.com" },
  });
  const [olderPage, media, contractUpload, contractDownload] = staffCookieApiPaths(STAFF_API_ID);
  try {
    for (const [method, path] of [
      ["GET", "/api/v3/inbox/pulse?list=1"], ["HEAD", "/api/v3/inbox/pulse"], ["POST", "/api/v3/inbox/presence"],
      ["GET", `${olderPage}?before_at=x`], ["HEAD", olderPage],
      ["GET", media], ["GET", `${media}?download=1`], ["HEAD", media],
      ["POST", contractUpload], ["POST", "/api/v3/team-chat-attachments"],
      ["GET", contractDownload], ["HEAD", contractDownload],
    ]) {
      const response = await proxy(request(path, method));
      // Connected: the anonymous caller reaches the live session gate (401),
      // not the platform_route_not_connected refusal (403).
      assert.equal(response.status, 401, `${method} ${path}`);
      assert.equal(response.headers.get("x-middleware-next"), null, `${method} ${path}`);
      if (method !== "HEAD") {
        assert.deepEqual(await response.json(), { error: "authentication_required" }, `${method} ${path}`);
      }
    }
    for (const path of STAFF_API_NEAR_MISS_PATHS) {
      for (const method of ["GET", "POST"]) {
        const response = await proxy(request(path, method));
        assert.equal(response.status, 403, `${method} ${path}`);
        assert.equal((await response.json()).error, "platform_route_not_connected", `${method} ${path}`);
      }
    }
  } finally {
    if (saved.url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = saved.url;
    if (saved.key === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = saved.key;
  }
});

// QA №59: адрес с чертой в конце раньше уходил в бесконечные переходы или в «не найдено».
test("a page address with a trailing slash redirects once to the address without it; APIs and writes stay as they were", async () => {
  const proxy = await loadBundledProxy();
  const ask = (url, method = "GET") => proxy(new NextRequest(url, { method, headers: { host: new URL(url).host } }));
  for (const [from, to] of [
    ["https://crm.evoadmissions.com/pipeline/", "/pipeline"],
    ["https://crm.evoadmissions.com/tasks/?view=all&q=a", "/tasks?view=all&q=a"],
    ["https://app.evoadmissions.com/portal/", "/portal"],
    ["https://crm.evoadmissions.com/auth/callback/?code=synthetic", "/auth/callback?code=synthetic"],
    ["https://crm.evoadmissions.com/platform-pending///", "/platform-pending"],
    // Начальные черты не уводят на чужой сайт: остаётся путь на этом же.
    ["https://crm.evoadmissions.com//evil.example/", "/evil.example"],
    ["https://crm.evoadmissions.com/\\evil.example/", "/evil.example"],
  ]) {
    const response = await ask(from);
    assert.equal(response.status, 308, from);
    const location = new URL(response.headers.get("location"), from);
    assert.equal(location.host, new URL(from).host, from);
    assert.equal(location.pathname + location.search, to, from);
  }
  const head = await ask("https://crm.evoadmissions.com/pipeline/", "HEAD");
  assert.equal(head.status, 308);
  const api = await ask("https://crm.evoadmissions.com/api/v3/inbox/pulse/");
  assert.equal(api.status, 403);
  assert.equal(api.headers.get("location"), null);
  const write = await ask("https://crm.evoadmissions.com/pipeline/", "POST");
  assert.equal(write.status, 403);
  // Скрытый адрес и с чертой скрыт: перехода нет.
  for (const path of ["/register/", "/dashboard/", "/metrics/", "/auth/platform-session/"]) {
    const hidden = await ask(`https://crm.evoadmissions.com${path}`);
    assert.equal(hidden.status, 404, path);
    assert.equal(hidden.headers.get("location"), null, path);
  }
});

// QA №57: прокси ведёт сотрудника с неизвестного адреса на /platform-pending — там обычная «Страница не найдена».
test("the unknown-address page is the ordinary not-found of the staff shell", async () => {
  const bundled = await build({
    entryPoints: [fileURLToPath(new URL("../src/app/(staff)/platform-pending/page.tsx", import.meta.url))],
    bundle: true, packages: "external", platform: "node", format: "cjs", write: false,
  });
  const loaded = { exports: {} };
  const require = createRequire(import.meta.url);
  const navigation = { notFound: () => { throw new Error("NEXT_NOT_FOUND"); } };
  new Function("require", "module", "exports", bundled.outputFiles[0].text)((id) => (id === "next/navigation" ? navigation : require(id)), loaded, loaded.exports);
  assert.throws(() => loaded.exports.default(), /NEXT_NOT_FOUND/u);
});

test("a retired address in a browser shows «Страница не найдена» with a way out, still a 404 before sign-in", async () => {
  const proxy = await loadBundledProxy();
  const open = (path, method = "GET") => proxy(new NextRequest(`https://crm.evoadmissions.com${path}`, {
    method, headers: { host: "crm.evoadmissions.com" },
  }));
  for (const path of ["/sales", "/reports", "/register"]) {
    const response = await open(path);
    assert.equal(response.status, 404, path);
    assert.match(response.headers.get("content-type"), /^text\/html/u);
    const page = await response.text();
    for (const word of [chromeWords.notFound.staffTitle, chromeWords.notFound.staffText, chromeWords.notFound.staffAction]) {
      assert.ok(page.includes(word), `${path}: ${word}`);
    }
    assert.match(page, /<a href="\/">/u);
    assert.equal(response.headers.get("x-middleware-next"), null);
    assert.equal(response.cookies.getAll().length, 0);
  }
  assert.equal(await (await open("/sales", "HEAD")).text(), "");
  const posted = await open("/sales", "POST");
  assert.equal(posted.status, 404);
  assert.equal(await posted.text(), "");
});
