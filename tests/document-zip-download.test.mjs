import assert from "node:assert/strict";
import test from "node:test";

import {
  DOCUMENT_ZIP_MAX_FILES,
  createPlatformDocumentZipHandler,
} from "../src/lib/server/platform-document-storage-route-handlers.ts";
import { isConnectedPlatformApi } from "../src/lib/platform-route-contract.ts";

// «Скачать ZIP» в документах дела (владелец 18.12): выбранные версии одним архивом, каждая через своё право и журнал.
const ORGANIZATION_ID = "11111111-1111-4111-8111-111111111111";
const CASE_ID = "22222222-2222-4222-8222-222222222222";
const SLOT_ID = "33333333-3333-4333-8333-333333333333";
const VERSIONS = ["44444444-4444-4444-8444-444444444441", "44444444-4444-4444-8444-444444444442", "44444444-4444-4444-8444-444444444443"];
const GRANT_ID = "66666666-6666-4666-8666-666666666666";
const AT = "2026-09-02T08:00:00+00:00";
const ACTOR = Object.freeze({ organizationId: ORGANIZATION_ID });

function zipDependencies({ authorization = { status: "authorized", actor: ACTOR }, deniedVersion = null, names = {} } = {}) {
  const calls = [];
  let currentVersion = null;
  let request = 0;
  const userClient = {
    schema() {
      return {
        async rpc(name, args) {
          calls.push(["user-rpc", name, args]);
          if (name === "document_download_name_v1") {
            return { data: { label: names[currentVersion] ?? "Паспорт", student_surname: "Фамилия", mime_type: "application/pdf", original_filename: "scan.pdf" }, error: null };
          }
          currentVersion = args.p_document_version_id;
          if (currentVersion === deniedVersion) return { data: null, error: { code: "42501" } };
          return { data: { document_download_grant_id: GRANT_ID, expires_at: AT, signed_url: null, storage_api_service_sign_required: true }, error: null };
        },
      };
    },
  };
  const serviceClient = {
    schema() {
      return {
        async rpc(name, args) {
          calls.push(["service-rpc", name, args]);
          return {
            data: {
              organization_id: ORGANIZATION_ID, student_case_id: CASE_ID, document_slot_id: SLOT_ID,
              document_version_id: currentVersion, document_download_grant_id: GRANT_ID,
              document_download_consumption_id: "77777777-7777-4777-8777-777777777777",
              document_access_event_id: "88888888-8888-4888-8888-888888888888", bucket_id: "platform-documents",
              object_name: `ab/${currentVersion.replaceAll("-", "").padEnd(62, "c")}`, max_signed_url_expires_in_seconds: 60,
              grant_expires_at: AT, signed_url: null, storage_api_service_sign_required: true,
            },
            error: null,
          };
        },
      };
    },
    storage: {
      from(bucket) {
        return {
          async download(path) {
            calls.push(["download", bucket, path]);
            return { data: new Blob([`%PDF-1.7 ${path}`], { type: "application/pdf" }), error: null };
          },
          async createSignedUrl() {
            throw new Error("a zip never signs a public link");
          },
        };
      },
    },
  };
  return {
    calls,
    dependencies: {
      async authorize() { return authorization; },
      async createUserClient() { return userClient; },
      createServiceClient() { return serviceClient; },
      supabaseOrigin() { return "http://127.0.0.1:54321"; },
      requestId() { request += 1; return `99999999-9999-4999-8999-${String(request).padStart(12, "0")}`; },
    },
  };
}

const zipRequest = (ids) => new Request(`http://app.test/api/v2/document-versions/zip?versions=${ids.join(",")}`);

test("ZIP grants, consumes and reads every selected version, then returns one attachment", async () => {
  const { calls, dependencies } = zipDependencies({ names: { [VERSIONS[1]]: "Паспорт" } });
  const response = await createPlatformDocumentZipHandler(dependencies)(zipRequest(VERSIONS));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/zip");
  assert.match(response.headers.get("content-disposition"), /^attachment; filename="documents\.zip"; filename\*=UTF-8''/u);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.subarray(0, 2).toString("latin1"), "PK");
  // Одинаковые имена не затирают друг друга в архиве.
  for (const name of ["Паспорт — Фамилия.pdf", "Паспорт — Фамилия (2).pdf", "Паспорт — Фамилия (3).pdf"]) {
    assert.ok(bytes.includes(Buffer.from(name)), name);
  }
  assert.deepEqual(calls.map(([kind, name]) => [kind, name]).slice(0, 4), [
    ["user-rpc", "grant_document_download"],
    ["user-rpc", "document_download_name_v1"],
    ["service-rpc", "consume_document_download_grant"],
    ["download", "platform-documents"],
  ]);
  const grants = calls.filter(([, name]) => name === "grant_document_download").map(([, , args]) => args);
  assert.deepEqual(grants.map((args) => args.p_document_version_id), VERSIONS);
  assert.ok(grants.every((args) => args.p_access_purpose === "staff_document_download" && args.p_organization_id === ORGANIZATION_ID));
  assert.equal(calls.filter(([, name]) => name === "consume_document_download_grant").length, 3);
});

test("ZIP refuses the whole archive when any one version is not allowed", async () => {
  const { calls, dependencies } = zipDependencies({ deniedVersion: VERSIONS[1] });
  const response = await createPlatformDocumentZipHandler(dependencies)(zipRequest(VERSIONS));
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "download_not_authorized" });
  assert.equal(calls.filter(([kind]) => kind === "download").length, 1);
});

test("ZIP rejects empty, malformed and oversized selections before any database call", async () => {
  for (const ids of [[], ["not-a-uuid"], [VERSIONS[0], "x"], Array.from({ length: DOCUMENT_ZIP_MAX_FILES + 1 }, (_, i) => `44444444-4444-4444-8444-${String(i).padStart(12, "0")}`)]) {
    const { calls, dependencies } = zipDependencies();
    const response = await createPlatformDocumentZipHandler(dependencies)(zipRequest(ids));
    assert.equal(response.status, 400, ids.join(","));
    assert.equal(calls.length, 0);
  }
});

test("ZIP stops anonymous and forbidden staff before Supabase", async () => {
  for (const [status, code] of [["anonymous", 401], ["forbidden", 403]]) {
    const { calls, dependencies } = zipDependencies({ authorization: { status } });
    const response = await createPlatformDocumentZipHandler(dependencies)(zipRequest(VERSIONS));
    assert.equal(response.status, code);
    assert.equal(calls.length, 0);
  }
});

test("only the exact ZIP path is a connected platform API", () => {
  assert.equal(isConnectedPlatformApi("/api/v2/document-versions/zip"), true);
  for (const path of ["/api/v2/document-versions/zip/", "/api/v2/document-versions/zip/extra", "/api/v2/document-versions/zips"]) {
    assert.equal(isConnectedPlatformApi(path), false, path);
  }
});
