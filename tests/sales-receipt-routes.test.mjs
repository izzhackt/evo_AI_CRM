// «Отчёт продаж»: the receipt upload and download routes. The real route module bundled with a fake session, database, storage and
// scanner; who may attach or open a receipt is proven by supabase/tests/platform_sales_register_payment_fields.sql.
// node --conditions=react-server --experimental-strip-types --test tests/sales-receipt-routes.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build } from "esbuild";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const FAKE = "const fake = () => globalThis.__salesReceipts;";
const STUBS = {
  "platform-auth": `${FAKE} export const resolvePlatformActor = async () => ({ status: "authenticated", actor: fake().actor });`,
  "supabase-server": `${FAKE} export const createSupabaseServerClient = async () => fake().session;`,
  "backend-config": "export const getPlatformSupabaseBackendConfig = () => ({});",
  "service-client": `${FAKE} export const createPlatformSupabaseServiceClient = () => fake().service;`,
  "clamd": `${FAKE} export class ClamdScanError extends Error { constructor(code) { super(code); this.code = code; } }
    export const scanBytesWithClamd = async () => { if (fake().infected) throw new ClamdScanError("infected"); return {}; };
    export const isClamdMalwareScanProof = () => true;`,
  "server-only": "",
  // The shared origin check lives in a module that lazily loads the student document pipeline; that pipeline is not under test.
  "document-storage": "export const studentPortalDocumentRouteTransport = () => null;",
};
const dir = mkdtempSync(join(tmpdir(), "sales-receipt-routes-"));
after(() => rmSync(dir, { recursive: true, force: true }));
writeFileSync(join(dir, "entry.ts"), `export * from ${JSON.stringify(root("src/lib/server/sales-receipt-route-handlers.ts"))};\n`);
await build({
  entryPoints: [join(dir, "entry.ts")], outfile: join(dir, "bundle.mjs"), bundle: true, format: "esm", platform: "node", logLevel: "silent",
  tsconfig: root("tsconfig.json"),
  plugins: [{
    name: "stubs",
    setup(b) {
      const stub = (filter, name) => b.onResolve({ filter }, () => ({ path: name, namespace: "stub" }));
      stub(/platform-auth(\.ts)?$/, "platform-auth");
      stub(/supabase\/server(\.ts)?$/, "supabase-server");
      stub(/platform-supabase-backend-config(\.ts)?$/, "backend-config");
      stub(/platform-supabase-service-client(\.ts)?$/, "service-client");
      stub(/clamd-malware-scanner(\.ts)?$/, "clamd");
      stub(/platform-document-storage-route-handlers(\.ts)?$/, "document-storage");
      stub(/^server-only$/, "server-only");
      b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: STUBS[args.path], loader: "js" }));
    },
  }],
});
const routes = await import(pathToFileURL(join(dir, "bundle.mjs")).href);
const upload = routes.createSalesReceiptUploadHandler();
const download = routes.createSalesReceiptDownloadHandler();

const id = (n) => `${n}0000000-0000-4000-8000-000000000001`;
const ORG = id(1);
const RECORD = id(2);
const MANAGER = { organizationId: ORG, membershipId: id(3), systemRole: "staff", presentationRole: null };

/** A session database that names the upload target, a service client that stores files and records them. */
function world({ actor = MANAGER, infected = false, target, record, file } = {}) {
  const log = { session: [], stored: [], removed: [], recorded: [] };
  globalThis.__salesReceipts = {
    actor, infected,
    session: { schema: () => ({ rpc: async (fn, args) => {
      log.session.push(fn);
      if (fn === "staff_sales_receipt_download_target_v1") return file ?? { error: { code: "42501" } };
      return target ?? { data: { organization_id: ORG, record_id: args.p_record_id, extra_payment_id: args.p_extra_payment_id,
        membership_id: actor.membershipId }, error: null };
    } }) },
    service: {
      storage: { from: () => ({
        upload: async (name) => { log.stored.push(name); return { error: null }; },
        remove: async (names) => { log.removed.push(...names); return { error: null }; },
        createSignedUrl: async (name) => ({ data: { signedUrl: `https://storage.test/${name}?token=x` }, error: null }),
      }) },
      schema: () => ({ rpc: async (fn, args) => { log.recorded.push({ fn, args }); return record ?? { data: { receipt_id: id(9) }, error: null }; } }),
    },
  };
  return log;
}
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]);
function post(query = "", { origin = "http://localhost", bytes = PDF, type = "application/pdf", name = "check.pdf" } = {}) {
  const body = new FormData();
  body.append("file", new File([bytes], name, { type }));
  return [new Request(`http://localhost/api/v3/sales-register-receipts/${RECORD}${query}`, { method: "POST", body, headers: { origin, host: "localhost" } }),
    { params: Promise.resolve({ recordId: RECORD }) }];
}

test("another site and an admin looking as someone else attach nothing: the database is not even asked", async () => {
  let log = world();
  assert.equal((await upload(...post("", { origin: "http://evil.test" }))).status, 403);
  assert.deepEqual([log.session, log.stored], [[], []]);
  log = world({ actor: { ...MANAGER, systemRole: "admin", presentationRole: "sales" } });
  assert.equal((await upload(...post())).status, 403);
  assert.deepEqual([log.session, log.stored], [[], []]);
});

test("the database decides who attaches; a refused or infected upload stores nothing", async () => {
  let log = world({ target: { data: null, error: { code: "42501" } } });
  assert.equal((await upload(...post())).status, 403);
  assert.deepEqual(log.stored, []);
  log = world({ infected: true });
  assert.equal((await upload(...post())).status, 422);
  assert.deepEqual(log.stored, []);
  log = world();
  assert.equal((await upload(...post("", { bytes: new Uint8Array([1, 2, 3, 4]) }))).status, 400);
  assert.deepEqual(log.stored, []);
});

test("a clean file goes into the record's folder and is written down for that payment", async () => {
  const log = world();
  const response = await upload(...post(`?payment=${id(4)}`));
  assert.equal(response.status, 201);
  assert.equal(log.stored.length, 1);
  assert.match(log.stored[0], new RegExp(`^sales-receipts/${ORG}/${RECORD}/[0-9a-f-]{36}$`));
  const [{ fn, args }] = log.recorded;
  assert.equal(fn, "record_sales_receipt_file_v1");
  assert.deepEqual([args.p_record_id, args.p_extra_payment_id, args.p_uploaded_by_membership_id, args.p_declared_mime_type,
    args.p_byte_size, args.p_original_filename, args.p_storage_object_name],
  [RECORD, id(4), MANAGER.membershipId, "application/pdf", PDF.byteLength, "check.pdf", log.stored[0]]);
});

test("control characters in a file name are dropped before it is written down: one of them would break reading the whole report", async () => {
  const log = world();
  assert.equal((await upload(...post("", { name: "scan\u0001\tcheck.pdf" }))).status, 201);
  assert.equal(log.recorded[0].args.p_original_filename, "scancheck.pdf");
});

test("if the file cannot be written down, it is taken back out of storage", async () => {
  const log = world({ record: { data: null, error: { code: "42501" } } });
  assert.equal((await upload(...post())).status, 403);
  assert.deepEqual(log.removed, log.stored);
  assert.equal(log.removed.length, 1);
});

test("a receipt opens through a short signed link, and only the record's own file", async () => {
  const context = { params: Promise.resolve({ recordId: RECORD, receiptId: id(9) }) };
  const request = new Request(`http://localhost/api/v3/sales-register-receipts/${RECORD}/${id(9)}/download`);
  const target = (name) => ({ data: { receipt_id: id(9), storage_object_name: name, original_filename: "check.pdf" }, error: null });
  world({ file: target(`sales-receipts/${ORG}/${RECORD}/${id(5)}`) });
  const opened = await download(request, context);
  assert.equal(opened.status, 307);
  assert.match(opened.headers.get("location"), /^https:\/\/storage\.test\/sales-receipts\/.*download=check\.pdf/);
  world({ file: target(`sales-receipts/${ORG}/${id(6)}/${id(5)}`) });
  assert.equal((await download(request, context)).status, 503);
  world();
  assert.equal((await download(request, context)).status, 403);
});
