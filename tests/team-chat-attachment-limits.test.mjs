import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { UPLOAD_MAX_BYTES } from "../src/lib/portal/upload-limits.ts";
import {
  TEAM_CHAT_ATTACHMENT_ACCEPT, TEAM_CHAT_ATTACHMENT_BUCKET, TEAM_CHAT_ATTACHMENT_MAX_BYTES, TEAM_CHAT_ATTACHMENT_MIME_TYPES,
  TEAM_CHAT_ATTACHMENTS_PER_MESSAGE, TEAM_CHAT_VOICE_MAX_MS, checkTeamChatAttachment, cleanTeamChatFileName,
  formatTeamChatFileSize, teamChatAttachmentKind, teamChatBaseMime, teamChatBytesMatchMime,
} from "../src/lib/team-chat-attachment-limits.ts";
import { uploadTeamChatAttachment } from "../src/lib/team-chat-attachment-client.ts";

// The limits are one module; SQL (migration 437) and supabase/config.toml repeat them by hand. This file checks the module's
// behaviour and then names the layer that drifted.

const root = new URL("..", import.meta.url).pathname;
const read = (path) => readFileSync(join(root, path), "utf8");

test("the limit is the product upload limit; five files, five minutes", () => {
  assert.equal(TEAM_CHAT_ATTACHMENT_MAX_BYTES, UPLOAD_MAX_BYTES);
  assert.equal(TEAM_CHAT_ATTACHMENTS_PER_MESSAGE, 5);
  assert.equal(TEAM_CHAT_VOICE_MAX_MS, 300_000);
});

test("a file is accepted only inside the size limit and the type list", () => {
  assert.deepEqual(checkTeamChatAttachment({ size: 1, type: "application/pdf" }), { ok: true, kind: "pdf", mimeType: "application/pdf" });
  assert.equal(checkTeamChatAttachment({ size: TEAM_CHAT_ATTACHMENT_MAX_BYTES, type: "image/png" }).ok, true);
  assert.equal(checkTeamChatAttachment({ size: TEAM_CHAT_ATTACHMENT_MAX_BYTES + 1, type: "image/png" }).reason, "too_large");
  assert.equal(checkTeamChatAttachment({ size: 0, type: "image/png" }).reason, "empty");
  assert.equal(checkTeamChatAttachment({ size: 1.5, type: "image/png" }).reason, "empty");
  for (const type of ["", "text/html", "application/x-msdownload", "image/svg+xml", "application/zip", "video/mp4", "application/octet-stream"]) {
    assert.equal(checkTeamChatAttachment({ size: 10, type }).reason, "type", type);
  }
});

test("the kind follows the type: PDF, photo, voice, anything else a file", () => {
  assert.equal(teamChatAttachmentKind("application/pdf"), "pdf");
  for (const type of ["image/jpeg", "image/png", "image/webp", "image/gif"]) assert.equal(teamChatAttachmentKind(type), "image", type);
  assert.equal(teamChatAttachmentKind("application/vnd.openxmlformats-officedocument.wordprocessingml.document"), "file");
  assert.equal(teamChatAttachmentKind("text/csv"), "file");
  // Audio picked as a file stays a file; only a recording from the microphone is a voice note, and only audio can be one.
  assert.equal(teamChatAttachmentKind("audio/mpeg"), "file");
  assert.equal(teamChatAttachmentKind("audio/webm", true), "voice");
  assert.equal(teamChatAttachmentKind("application/pdf", true), null);
  assert.equal(teamChatAttachmentKind("text/html"), null);
});

test("a recorded type with codec parameters is read by its base type", () => {
  assert.equal(teamChatBaseMime("Audio/WebM;codecs=opus"), "audio/webm");
  assert.equal(teamChatBaseMime(" audio/mp4 "), "audio/mp4");
  assert.equal(teamChatBaseMime(null), "");
  assert.equal(checkTeamChatAttachment({ size: 100, type: "audio/webm;codecs=opus", voice: true, durationMs: 1200 }).ok, true);
});

test("voice needs a duration between 1 ms and five minutes; other files have none", () => {
  const voice = (durationMs) => checkTeamChatAttachment({ size: 100, type: "audio/mp4", voice: true, durationMs });
  assert.equal(voice(1).ok, true);
  assert.equal(voice(300_000).ok, true);
  for (const bad of [0, -5, 300_001, null, undefined, 1.5, Number.NaN]) assert.equal(voice(bad).reason, "duration", String(bad));
  assert.equal(checkTeamChatAttachment({ size: 100, type: "application/pdf", durationMs: 1000 }).reason, "duration");
});

test("a file name loses its path, control characters and excess length", () => {
  assert.equal(cleanTeamChatFileName("C:\\Users\\a\\договор.pdf"), "договор.pdf");
  assert.equal(cleanTeamChatFileName("../../etc/passwd"), "passwd");
  assert.equal(cleanTeamChatFileName("a\u0000b\nc.txt"), "abc.txt");
  assert.equal(cleanTeamChatFileName("   "), null);
  assert.equal(cleanTeamChatFileName(undefined), null);
  assert.equal(Array.from(cleanTeamChatFileName("я".repeat(500))).length, 200);
});

test("the first bytes must agree with the type the viewer opens itself", () => {
  const bytes = (...values) => Uint8Array.from(values);
  assert.equal(teamChatBytesMatchMime(bytes(0x25, 0x50, 0x44, 0x46, 0x2d, 0x31), "application/pdf"), true);
  assert.equal(teamChatBytesMatchMime(bytes(0x3c, 0x68, 0x74, 0x6d, 0x6c), "application/pdf"), false);
  assert.equal(teamChatBytesMatchMime(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), "image/png"), true);
  assert.equal(teamChatBytesMatchMime(bytes(0xff, 0xd8, 0xff, 0xe0), "image/jpeg"), true);
  assert.equal(teamChatBytesMatchMime(bytes(0x3c, 0x73, 0x76, 0x67), "image/jpeg"), false);
  assert.equal(teamChatBytesMatchMime(bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50), "image/webp"), true);
  assert.equal(teamChatBytesMatchMime(bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x41, 0x56, 0x49, 0x20), "image/webp"), false);
  assert.equal(teamChatBytesMatchMime(bytes(1, 2, 3), "text/plain"), true);
});

test("sizes read in Russian units", () => {
  assert.equal(formatTeamChatFileSize(512), "512 Б");
  assert.equal(formatTeamChatFileSize(2048), "2 КБ");
  assert.equal(formatTeamChatFileSize(5 * 1024 * 1024 + 300 * 1024), "5,3 МБ");
  assert.equal(formatTeamChatFileSize(-1), "");
});

test("the file picker offers every type except the microphone formats", () => {
  const accept = TEAM_CHAT_ATTACHMENT_ACCEPT.split(",");
  assert.ok(accept.includes("application/pdf") && accept.includes("image/png"));
  assert.ok(!accept.includes("audio/webm") && !accept.includes("audio/mp4"));
});

// ---- Drift between layers ------------------------------------------------------------------------------------------------

function parseSize(text) {
  const match = /^(\d+)\s*MiB$/u.exec(text.trim());
  assert.ok(match, `cannot read size «${text}»`);
  return Number(match[1]) * 1024 ** 2;
}

test("supabase/config.toml: bucket limit and types follow the module", () => {
  const config = read("supabase/config.toml");
  const block = new RegExp(`\\[storage\\.buckets\\.${TEAM_CHAT_ATTACHMENT_BUCKET}\\]([\\s\\S]*?)(?:\\n\\[|$)`, "u").exec(config);
  assert.ok(block, `config.toml layer: bucket ${TEAM_CHAT_ATTACHMENT_BUCKET} is missing`);
  assert.match(block[1], /public = false/u, "config.toml layer: the chat bucket must stay private");
  assert.equal(parseSize(/file_size_limit = "([^"]+)"/u.exec(block[1])[1]), TEAM_CHAT_ATTACHMENT_MAX_BYTES, "config.toml layer: file_size_limit drifted");
  const mimes = [...(/allowed_mime_types = \[([^\]]*)\]/u.exec(block[1])[1]).matchAll(/"([^"]+)"/gu)].map((match) => match[1]);
  assert.deepEqual(mimes, [...TEAM_CHAT_ATTACHMENT_MIME_TYPES], "config.toml layer: allowed_mime_types drifted from TEAM_CHAT_ATTACHMENT_MIME_TYPES");
});

test("migration 437: bucket, table check and reserve function follow the module", () => {
  const name = readdirSync(join(root, "supabase/migrations")).find((file) => /^\d+_platform_team_chat_attachments\.sql$/u.test(file));
  assert.ok(name, "SQL layer: the team chat attachments migration is missing");
  const sql = read(`supabase/migrations/${name}`);
  const list = (text) => [...text.matchAll(/'([^']+)'/gu)].map((match) => match[1]);
  const bucket = /VALUES \('platform-team-chat-files', 'platform-team-chat-files', FALSE, (\d+), ARRAY\[([^\]]*)\]\)/u.exec(sql);
  assert.ok(bucket, "SQL layer: bucket insert not found");
  assert.equal(Number(bucket[1]), TEAM_CHAT_ATTACHMENT_MAX_BYTES, "SQL layer: bucket file_size_limit drifted");
  assert.deepEqual(list(bucket[2]), [...TEAM_CHAT_ATTACHMENT_MIME_TYPES], "SQL layer: bucket MIME list drifted");
  assert.match(sql, new RegExp(`cardinality\\(b\\.allowed_mime_types\\) = ${TEAM_CHAT_ATTACHMENT_MIME_TYPES.length}\\b`, "u"), "SQL layer: the bucket drift check counts another list");
  const check = /mime_type TEXT NOT NULL CHECK \(mime_type IN \(([^)]*)\)\)/u.exec(sql);
  assert.ok(check, "SQL layer: table MIME check not found");
  assert.deepEqual(list(check[1]), [...TEAM_CHAT_ATTACHMENT_MIME_TYPES], "SQL layer: table MIME check drifted");
  const reserve = /CREATE FUNCTION platform\.team_chat_attachment_reserve_v1[\s\S]*?END \$\$;/u.exec(sql)?.[0] ?? "";
  assert.deepEqual([...new Set(list(/v_mime NOT IN \(([^)]*)\)/u.exec(reserve)?.[1] ?? ""))], [...TEAM_CHAT_ATTACHMENT_MIME_TYPES], "SQL layer: reserve MIME list drifted");
  for (const text of [reserve, sql.slice(sql.indexOf("CREATE TABLE platform.team_chat_attachments"))]) {
    assert.match(text, new RegExp(`\\b${TEAM_CHAT_ATTACHMENT_MAX_BYTES}\\b`, "u"), "SQL layer: the byte limit is not the module's");
    assert.match(text, new RegExp(`\\b${TEAM_CHAT_VOICE_MAX_MS}\\b`, "u"), "SQL layer: the voice limit is not the module's");
  }
  assert.match(sql, new RegExp(`jsonb_array_length\\(p_input -> 'attachmentIds'\\) > ${TEAM_CHAT_ATTACHMENTS_PER_MESSAGE}\\b`, "u"), "SQL layer: files per message drifted");
});

test("a retry is offered only when the same file could get another answer", async () => {
  const pdf = new File(["%PDF-1.4 synthetic"], "synthetic.pdf", { type: "application/pdf" });
  const send = (file, status) => uploadTeamChatAttachment({
    channel: "general", requestId: "00000000-0000-4000-8000-000000000001", file,
    fetcher: async () => { if (status === 0) throw new Error("offline"); return new Response("{}", { status }); },
  });
  for (const status of [400, 403, 413, 422]) assert.equal((await send(pdf, status)).retryable, false, String(status));
  for (const status of [401, 409, 429, 500, 503, 0]) assert.equal((await send(pdf, status)).retryable, true, String(status));
  // Too large and wrong type are refused on the spot: the request is not even sent, and repeating cannot help.
  const big = { size: TEAM_CHAT_ATTACHMENT_MAX_BYTES + 1, type: "application/pdf", name: "big.pdf" };
  for (const file of [big, new File(["x"], "synthetic.zip", { type: "application/zip" })]) {
    const result = await send(file, 200);
    assert.equal(result.ok, false);
    assert.equal(result.retryable, false);
  }
});
