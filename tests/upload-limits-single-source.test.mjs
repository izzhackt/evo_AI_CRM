import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import {
  DOCX_MIME_TYPE,
  STUDENT_DOCUMENT_ACCEPT,
  STUDENT_DOCUMENT_MIME_TYPES,
  UPLOAD_DOCUMENT_ACCEPT,
  UPLOAD_DOCUMENT_MIME_TYPES,
  UPLOAD_MAX_BYTES,
  UPLOAD_MULTIPART_MAX_BYTES,
  UPLOAD_MULTIPART_OVERHEAD_BYTES,
  isStudentDocumentMimeType,
  isUploadDocumentMimeType,
  studentDocumentMimeTypeOf,
} from "../src/lib/portal/upload-limits.ts";
import { PLATFORM_COMPANY_FILE_MIME_TYPES } from "../src/lib/platform-company-files.ts";
import { AI_UPLOAD_FORMATS, AI_UPLOAD_MAX_BYTES } from "../src/lib/v3/ai-agent-knowledge.ts";

// One 25 MiB upload limit and one PDF/JPEG/PNG list live in src/lib/portal/upload-limits.ts. The same numbers are
// written by hand in SQL (live function and bucket definitions), supabase/config.toml and the edge Caddyfile.
// This test compares every layer with the module and names the layer that drifted.

const root = new URL("..", import.meta.url).pathname;
const read = (path) => readFileSync(join(root, path), "utf8");
const migrationNames = readdirSync(join(root, "supabase/migrations")).filter((name) => /^\d+_.+\.sql$/u.test(name)).sort(
  (a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10) || a.localeCompare(b),
);
const migrations = migrationNames.map((name) => ({ name, number: Number.parseInt(name, 10), text: read(`supabase/migrations/${name}`) }));
const DOC_MIMES = new Set(UPLOAD_DOCUMENT_MIME_TYPES);
const sorted = (values) => [...values].sort();

/** Text of the LATEST migration definition of a function: from its CREATE up to the next top-level statement. */
function latestFunction(name) {
  const header = new RegExp(`CREATE (?:OR REPLACE )?FUNCTION ${name.replace(/\./gu, "\\.")}\\s*\\(`, "gu");
  let found = null;
  for (const migration of migrations) {
    for (const match of migration.text.matchAll(header)) found = { migration, start: match.index };
  }
  assert.ok(found, `SQL: no migration defines function ${name}`);
  const rest = found.migration.text.slice(found.start + 1);
  const end = rest.search(/\n(?:CREATE|ALTER|REVOKE|GRANT|DROP|COMMENT ON)\b/u);
  return { file: found.migration.name, body: end === -1 ? rest : rest.slice(0, end) };
}

function documentMimesIn(body) {
  return new Set([...body.matchAll(/'(application\/pdf|image\/jpeg|image\/png)'/gu)].map((match) => match[1]));
}

function parseSize(text) {
  const match = /^(\d+)\s*(KiB|MiB|GiB|KB|MB|GB)$/u.exec(text.trim());
  assert.ok(match, `cannot read size «${text}»`);
  const unit = { KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3, KB: 1000, MB: 1000 ** 2, GB: 1000 ** 3 }[match[2]];
  return Number(match[1]) * unit;
}

test("upload-limits module: 25 MiB, 1 MiB multipart overhead, PDF/JPEG/PNG", () => {
  assert.equal(UPLOAD_MAX_BYTES, 26214400, "the byte limit changed: update SQL, config.toml and Caddy in the same PR");
  assert.equal(UPLOAD_MULTIPART_OVERHEAD_BYTES, 1048576);
  assert.equal(UPLOAD_MULTIPART_MAX_BYTES, UPLOAD_MAX_BYTES + UPLOAD_MULTIPART_OVERHEAD_BYTES);
  assert.deepEqual([...UPLOAD_DOCUMENT_MIME_TYPES], ["application/pdf", "image/jpeg", "image/png"]);
  assert.equal(UPLOAD_DOCUMENT_ACCEPT, "application/pdf,image/jpeg,image/png");
  assert.equal(isUploadDocumentMimeType("image/png"), true);
  assert.equal(isUploadDocumentMimeType("image/gif"), false);
  assert.equal(isUploadDocumentMimeType(null), false);
  assert.equal(isUploadDocumentMimeType(DOCX_MIME_TYPE), false, "receipts, contracts and recognition stay on PDF/JPEG/PNG");
});

test("student documents (447): PDF/JPEG/PNG plus Word .docx, never the old .doc", () => {
  assert.deepEqual([...STUDENT_DOCUMENT_MIME_TYPES], [...UPLOAD_DOCUMENT_MIME_TYPES, DOCX_MIME_TYPE]);
  assert.equal(DOCX_MIME_TYPE, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assert.equal(STUDENT_DOCUMENT_ACCEPT, `${[...STUDENT_DOCUMENT_MIME_TYPES].join(",")},.docx`);
  assert.equal(isStudentDocumentMimeType(DOCX_MIME_TYPE), true);
  assert.equal(isStudentDocumentMimeType("application/msword"), false);
  assert.equal(studentDocumentMimeTypeOf({ name: "Эссе.docx", type: "" }), DOCX_MIME_TYPE, "an unnamed type falls back to the .docx extension");
  assert.equal(studentDocumentMimeTypeOf({ name: "Эссе.docx", type: "application/octet-stream" }), DOCX_MIME_TYPE);
  assert.equal(studentDocumentMimeTypeOf({ name: "Эссе.doc", type: "" }), null);
  assert.equal(studentDocumentMimeTypeOf({ name: "photo.heic", type: "image/heic" }), null);
  assert.equal(studentDocumentMimeTypeOf({ name: "scan.pdf", type: "application/pdf" }), "application/pdf");
});

test("TypeScript copies that must follow the module", () => {
  assert.equal(AI_UPLOAD_MAX_BYTES, UPLOAD_MAX_BYTES, "src/lib/v3/ai-agent-knowledge.ts AI_UPLOAD_MAX_BYTES drifted");
});

test("no hand-written 25 MiB literal or PDF/JPEG/PNG list is left in src/ or mobile/src", () => {
  const offenders = [];
  const skip = new Set(["src/lib/portal/upload-limits.ts"]);
  function walk(directory) {
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!["node_modules", "__tests__", "test-fixtures", ".expo"].includes(entry.name)) walk(path);
      } else if (/\.(?:ts|tsx)$/u.test(entry.name) && !/\.(?:test|spec)\./u.test(entry.name) && !skip.has(path)) {
        const text = read(path);
        if (/\b26214400\b|\b25 \* 1024 \* 1024\b|"application\/pdf",\s*"image\/jpeg",\s*"image\/png"|application\/pdf,image\/jpeg,image\/png/u.test(text)) {
          offenders.push(path);
        }
      }
    }
  }
  walk("src");
  walk("mobile/src");
  assert.deepEqual(offenders, [], "import UPLOAD_* from src/lib/portal/upload-limits.ts instead of repeating the number or list");
});

test("standalone scripts (cannot import TypeScript) mirror the module", () => {
  const inspect = read("scripts/document-source/inspect.mjs");
  assert.match(inspect, /const MAX_BYTES = 25 \* 1024 \* 1024;/u, "scripts/document-source/inspect.mjs: byte limit drifted from UPLOAD_MAX_BYTES");
  assert.deepEqual(
    [...inspect.match(/const TYPES = \[([^\]]*)\]/u)[1].matchAll(/"([^"]+)"/gu)].map((match) => match[1]),
    [...UPLOAD_DOCUMENT_MIME_TYPES],
    "scripts/document-source/inspect.mjs: MIME list drifted from UPLOAD_DOCUMENT_MIME_TYPES",
  );
  assert.match(read("scripts/lib/document-recognition-predispatch-proof.mjs"), /sourceBytes <= 25 \* 1024 \* 1024/u,
    "scripts/lib/document-recognition-predispatch-proof.mjs: byte limit drifted from UPLOAD_MAX_BYTES");
});

// Latest SQL definitions. A function's last CREATE wins; older migrations are history and are not compared.
const SQL_FUNCTIONS = [
  { name: "platform_private.application_document_metadata", mimes: DOC_MIMES },
  { name: "platform.record_student_payment_proof_v1", mimes: DOC_MIMES },
  { name: "platform.record_student_payment_receipt_v1", mimes: DOC_MIMES },
  { name: "platform.record_payment_details_v1", mimes: new Set(["image/jpeg", "image/png"]) },
  { name: "platform.record_pending_receipt_v1", mimes: DOC_MIMES },
  { name: "private.reserve_message_media_attachment", mimes: DOC_MIMES },
  { name: "platform_private.document_recognition_source", mimes: DOC_MIMES },
  { name: "platform.ai_agent_document_upload_v1", mimes: null },
  { name: "platform.ai_agent_tool_get_document_file_v1", mimes: null },
];

for (const spec of SQL_FUNCTIONS) {
  test(`SQL ${spec.name}: byte limit and types follow the module`, () => {
    const { file, body } = latestFunction(spec.name);
    const where = `SQL layer, latest definition of ${spec.name} in supabase/migrations/${file}`;
    assert.match(body, new RegExp(`\\b${UPLOAD_MAX_BYTES}\\b`, "u"), `${where}: byte limit is not ${UPLOAD_MAX_BYTES} (UPLOAD_MAX_BYTES)`);
    const others = [...body.matchAll(/\b(2[0-9]{7})\b/gu)].map((match) => Number(match[1])).filter((n) => n !== UPLOAD_MAX_BYTES && n !== 20971520);
    assert.deepEqual(others, [], `${where}: another size literal sits beside the upload limit`);
    if (spec.mimes) assert.deepEqual(sorted(documentMimesIn(body)), sorted(spec.mimes), `${where}: MIME list drifted from UPLOAD_DOCUMENT_MIME_TYPES`);
  });
}

// Student documents (447): the latest write-side definitions name Word .docx and never the old .doc; recognition stays without Word.
const STUDENT_DOCUMENT_SQL = [
  "platform.preflight_document_upload",
  "platform.record_document_version_metadata",
  "platform.reserve_document_upload_after_ingress_scan",
  "platform_private.application_document_metadata",
  "platform_private.application_document_reserve_step",
];
for (const name of STUDENT_DOCUMENT_SQL) {
  test(`SQL ${name}: student document types follow STUDENT_DOCUMENT_MIME_TYPES`, () => {
    const { file, body } = latestFunction(name);
    for (const mime of STUDENT_DOCUMENT_MIME_TYPES) {
      assert.ok(body.includes(`'${mime}'`), `SQL layer, latest definition of ${name} in supabase/migrations/${file}: ${mime} is missing`);
    }
    assert.ok(!body.includes("'application/msword'"), `SQL layer, ${name} in ${file}: the old .doc must not be accepted`);
  });
}
test("SQL document_recognition_source: recognition stays on PDF/JPEG/PNG", () => {
  const { body } = latestFunction("platform_private.document_recognition_source");
  assert.ok(!body.includes(DOCX_MIME_TYPE), "recognition must not read Word files");
});
test("SQL platform-documents bucket and CHECKs (latest migration) follow STUDENT_DOCUMENT_MIME_TYPES", () => {
  const insert = /VALUES \('platform-documents', 'platform-documents', FALSE, (\d+),\s*ARRAY\[([^\]]*)\]\)/u;
  const latest = migrations.filter((item) => insert.test(item.text)).at(-1);
  assert.ok(latest, "SQL: no migration sets the platform-documents MIME list");
  const list = insert.exec(latest.text);
  assert.equal(Number(list[1]), UPLOAD_MAX_BYTES, `SQL layer (${latest.name}) bucket platform-documents file_size_limit drifted from UPLOAD_MAX_BYTES`);
  list[1] = list[2];
  assert.ok(list, `${latest.name}: platform-documents MIME list not found`);
  assert.deepEqual([...list[1].matchAll(/'([^']+)'/gu)].map((match) => match[1]), [...STUDENT_DOCUMENT_MIME_TYPES],
    `SQL layer (${latest.name}) bucket platform-documents MIME list drifted from STUDENT_DOCUMENT_MIME_TYPES`);
  for (const check of ["document_versions_declared_mime_type_check", "document_upload_reservations_declared_mime_type_check"]) {
    const defined = migrations.filter((item) => item.text.includes(`ADD CONSTRAINT ${check}`)).at(-1);
    assert.ok(defined, `SQL: no migration redefines ${check}`);
    const clause = new RegExp(`ADD CONSTRAINT ${check} CHECK \\(\\s*declared_mime_type IN \\(([^)]*)\\)`, "u").exec(defined.text);
    assert.ok(clause, `${defined.name}: ${check} not found`);
    assert.deepEqual([...clause[1].matchAll(/'([^']+)'/gu)].map((match) => match[1]), [...STUDENT_DOCUMENT_MIME_TYPES],
      `SQL layer (${defined.name}) ${check} drifted from STUDENT_DOCUMENT_MIME_TYPES`);
  }
});

// Чеки «Отчёта продаж» (497): размер и типы держат CHECK таблицы, а не функция записи.
test("SQL sales_register_receipts CHECKs: byte limit and types follow the module", () => {
  const migration = migrations.filter((item) => item.text.includes("CREATE TABLE platform_private.sales_register_receipts (")).at(-1);
  assert.ok(migration, "SQL: no migration creates platform_private.sales_register_receipts");
  const table = /CREATE TABLE platform_private\.sales_register_receipts \(([\s\S]*?)\n\);/u.exec(migration.text);
  const where = `SQL layer (${migration.name}) sales_register_receipts`;
  assert.match(table[1], new RegExp(`byte_size BETWEEN 1 AND ${UPLOAD_MAX_BYTES}\\b`, "u"), `${where}: byte limit is not ${UPLOAD_MAX_BYTES} (UPLOAD_MAX_BYTES)`);
  assert.deepEqual(sorted(documentMimesIn(table[1])), sorted(DOC_MIMES), `${where}: MIME list drifted from UPLOAD_DOCUMENT_MIME_TYPES`);
});

test("SQL platform-ai-agent-knowledge bucket (migration 271): limit and MIME types follow the AI upload formats", () => {
  const migration = migrations.filter((item) => item.text.includes("'platform-ai-agent-knowledge', 'platform-ai-agent-knowledge'")).at(-1);
  assert.ok(migration, "SQL: bucket platform-ai-agent-knowledge is not created in any migration");
  const insert = /VALUES \('platform-ai-agent-knowledge', 'platform-ai-agent-knowledge', FALSE, (\d+), ARRAY\[([^\]]*)\]\)/u.exec(migration.text);
  assert.ok(insert, `${migration.name}: bucket insert not found`);
  assert.equal(Number(insert[1]), AI_UPLOAD_MAX_BYTES, `SQL layer (${migration.name}) bucket platform-ai-agent-knowledge file_size_limit drifted from AI_UPLOAD_MAX_BYTES`);
  const sql = [...insert[2].matchAll(/'([^']+)'/gu)].map((match) => match[1]);
  assert.deepEqual(sorted(sql), sorted(new Set(AI_UPLOAD_FORMATS.map((format) => format.mimeType))),
    `SQL layer (${migration.name}) bucket platform-ai-agent-knowledge MIME list drifted from AI_UPLOAD_FORMATS`);
});

function bucket(name) {
  const config = read("supabase/config.toml");
  const match = new RegExp(`\\[storage\\.buckets\\.${name}\\]([\\s\\S]*?)(?:\\n\\[|$)`, "u").exec(config);
  assert.ok(match, `supabase/config.toml: bucket ${name} is missing`);
  const size = /file_size_limit = "([^"]+)"/u.exec(match[1]);
  const mimes = /allowed_mime_types = \[([^\]]*)\]/u.exec(match[1]);
  assert.ok(size && mimes, `supabase/config.toml: bucket ${name} has no file_size_limit or allowed_mime_types`);
  return { size: parseSize(size[1]), mimes: [...mimes[1].matchAll(/"([^"]+)"/gu)].map((item) => item[1]) };
}

test("supabase/config.toml buckets follow the module", () => {
  const documents = bucket("platform-documents");
  assert.equal(documents.size, UPLOAD_MAX_BYTES, "config.toml layer: platform-documents file_size_limit drifted from UPLOAD_MAX_BYTES");
  assert.deepEqual(documents.mimes, [...STUDENT_DOCUMENT_MIME_TYPES], "config.toml layer: platform-documents allowed_mime_types drifted from STUDENT_DOCUMENT_MIME_TYPES");
  const company = bucket("platform-company-files");
  assert.equal(company.size, UPLOAD_MAX_BYTES, "config.toml layer: platform-company-files file_size_limit drifted from UPLOAD_MAX_BYTES");
  assert.deepEqual(company.mimes, [...PLATFORM_COMPANY_FILE_MIME_TYPES], "config.toml layer: platform-company-files allowed_mime_types drifted from PLATFORM_COMPANY_FILE_MIME_TYPES");
  assert.deepEqual(company.mimes.slice(0, 3), [...UPLOAD_DOCUMENT_MIME_TYPES], "config.toml layer: the company-files list must start with the document types");
  const globalLimit = /\[storage\]\s[^[]*?file_size_limit = "([^"]+)"/u.exec(read("supabase/config.toml"));
  assert.ok(globalLimit && parseSize(globalLimit[1]) >= UPLOAD_MAX_BYTES, "config.toml layer: global [storage] file_size_limit is below the upload limit");
});

test("edge Caddyfile: the host that serves uploads accepts limit + multipart overhead", () => {
  const caddy = read("deploy/edge/Caddyfile.evo-edge");
  const block = /^crm\.evoadmissions\.com, app\.evoadmissions\.com \{\n([\s\S]*?)\n\}/mu.exec(caddy);
  assert.ok(block, "Caddy layer: block «crm.evoadmissions.com, app.evoadmissions.com» not found");
  const cap = /request_body \{\s*max_size (\S+)\s*\}/u.exec(block[1]);
  assert.ok(cap, "Caddy layer: no request_body max_size for the upload host");
  assert.ok(parseSize(cap[1]) >= UPLOAD_MULTIPART_MAX_BYTES,
    `Caddy layer: max_size ${cap[1]} is below UPLOAD_MULTIPART_MAX_BYTES (${UPLOAD_MULTIPART_MAX_BYTES}); uploads would be cut off at the edge`);
});

// Видео в шагах пути (миграция 390): свой предел 50 МиБ и один тип video/mp4 живут в src/lib/timeline-video-limits.ts.
test("timeline videos (390): bucket, SQL checks and config.toml follow src/lib/timeline-video-limits.ts", async () => {
  const { TIMELINE_VIDEO_BUCKET, TIMELINE_VIDEO_MAX_BYTES, TIMELINE_VIDEO_MIME_TYPES } = await import("../src/lib/timeline-video-limits.ts");
  assert.equal(TIMELINE_VIDEO_BUCKET, "portal-videos");
  assert.equal(TIMELINE_VIDEO_MAX_BYTES, 52428800, "the video limit changed: update SQL and config.toml in the same PR");
  assert.deepEqual([...TIMELINE_VIDEO_MIME_TYPES], ["video/mp4"]);
  const migration = migrations.filter((item) => item.text.includes(`'${TIMELINE_VIDEO_BUCKET}', '${TIMELINE_VIDEO_BUCKET}'`)).at(-1);
  assert.ok(migration, `SQL: bucket ${TIMELINE_VIDEO_BUCKET} is not created in any migration`);
  const insert = /VALUES \('portal-videos', 'portal-videos', TRUE, (\d+), ARRAY\[([^\]]*)\]\)/u.exec(migration.text);
  assert.ok(insert, `${migration.name}: public bucket insert not found`);
  assert.equal(Number(insert[1]), TIMELINE_VIDEO_MAX_BYTES, `SQL layer (${migration.name}) bucket file_size_limit drifted`);
  assert.deepEqual([...insert[2].matchAll(/'([^']+)'/gu)].map((match) => match[1]), [...TIMELINE_VIDEO_MIME_TYPES],
    `SQL layer (${migration.name}) bucket MIME list drifted`);
  const { file, body } = latestFunction("platform.record_timeline_video_v1");
  assert.match(body, new RegExp(`BETWEEN 1 AND ${TIMELINE_VIDEO_MAX_BYTES}\\b`, "u"), `SQL ${file}: record_timeline_video_v1 byte limit drifted`);
  assert.match(body, /= 'video\/mp4'/u, `SQL ${file}: record_timeline_video_v1 no longer checks video/mp4`);
  const table = /CREATE TABLE platform\.timeline_videos \(([\s\S]*?)\n\);/u.exec(migration.text);
  assert.ok(table, `${migration.name}: table platform.timeline_videos not found`);
  assert.match(table[1], new RegExp(`byte_size BETWEEN 1 AND ${TIMELINE_VIDEO_MAX_BYTES} AND mime_type = 'video/mp4'`, "u"),
    `SQL layer (${migration.name}) table CHECK drifted`);
  const config = bucket(TIMELINE_VIDEO_BUCKET);
  assert.equal(config.size, TIMELINE_VIDEO_MAX_BYTES, "config.toml layer: portal-videos file_size_limit drifted from TIMELINE_VIDEO_MAX_BYTES");
  assert.deepEqual(config.mimes, [...TIMELINE_VIDEO_MIME_TYPES], "config.toml layer: portal-videos allowed_mime_types drifted");
  assert.match(/\[storage\.buckets\.portal-videos\]([\s\S]*?)(?:\n\[|$)/u.exec(read("supabase/config.toml"))[1], /public = true/u,
    "config.toml layer: portal-videos must stay public (owner decision R1)");
  const globalLimit = /\[storage\]\s[^[]*?file_size_limit = "([^"]+)"/u.exec(read("supabase/config.toml"));
  assert.ok(globalLimit && parseSize(globalLimit[1]) >= TIMELINE_VIDEO_MAX_BYTES, "config.toml layer: global [storage] limit is below the video limit");
});
