// «Быстрые ответы», пакеты: какие файлы принимаются, как их видит клиент и что делает загрузка. Данные выдуманные; база и хранилище — заглушки.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { isConnectedPlatformApi } from "../src/lib/platform-route-contract.ts";
import { ClamdScanError } from "../src/lib/server/clamd-malware-scanner.ts";
import { createQuickReplyFileViewHandler, createQuickReplyUploadHandler } from "../src/lib/server/quick-replies-route-handlers.ts";
import {
  QUICK_REPLY_ATTACH_MAX_BYTES, QUICK_REPLY_FILE_MAX_BYTES, QUICK_REPLY_FILE_MIMES, QUICK_REPLY_PACKAGE_MAX_BYTES,
  QUICK_REPLY_PACKAGE_MAX_FILES, parseQuickReplyPackages, quickReplyFileName, quickReplyFileProblem, quickReplyFilesSummary, quickReplyPackageProblem,
  quickReplyUniqueName, sniffQuickReplyMime,
} from "../src/lib/v3/quick-reply-packages.ts";

const ID = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = (fields) => ({
  systemRole: "staff", presentationRole: null, permissionKeys: [], assignments: [], organizationId: ID(1), membershipId: ID(2), ...fields,
});
const SALES = actor({ permissionKeys: ["lead.read", "lead.sales.workflow.manage", "communication.read.full"] });
const CURATOR = actor({ permissionKeys: ["case.read.full", "communication.read.full", "communication.manual.send"] });

const text = (value) => Array.from(value, (char) => char.charCodeAt(0));
/** `ftyp` с главным и совместимыми брендами — как начинается любой MP4, MOV или HEIC. */
const ftyp = (major, ...compatible) => {
  const size = 16 + compatible.length * 4;
  return Uint8Array.from([0, 0, 0, size, ...text("ftyp"), ...text(major), 0, 0, 0, 0, ...compatible.flatMap(text)]);
};
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ...text("JFIF"), 0, 0, 0, 0]);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const PDF = Uint8Array.from(text("%PDF-1.7 synthetic"));
const MP4 = ftyp("mp42", "mp42", "isom");

test("тип файла определяется по байтам: фото, видео MP4 и PDF; MOV, HEIC и прочее — нет", () => {
  assert.equal(sniffQuickReplyMime(JPEG), "image/jpeg");
  assert.equal(sniffQuickReplyMime(PNG), "image/png");
  assert.equal(sniffQuickReplyMime(PDF), "application/pdf");
  assert.equal(sniffQuickReplyMime(MP4), "video/mp4");
  assert.equal(sniffQuickReplyMime(ftyp("isom", "avc1")), "video/mp4");
  assert.equal(sniffQuickReplyMime(ftyp("qt  ", "qt  ")), null, "MOV");
  assert.equal(sniffQuickReplyMime(ftyp("heic", "mif1", "heic")), null, "HEIC");
  assert.equal(sniffQuickReplyMime(ftyp("avif", "mif1")), null, "AVIF");
  assert.equal(sniffQuickReplyMime(ftyp("M4A ", "M4A ")), null, "только звук");
  assert.equal(sniffQuickReplyMime(Uint8Array.from(text("<html>привет</html>"))), null);
  assert.equal(sniffQuickReplyMime(Uint8Array.from([0xff, 0xd8])), null);
  // Размер блока пишет отправитель: бренд дальше 4 КБ уже не читается.
  const far = [...Array.from({ length: 1100 }, () => "zzzz"), "isom"];
  const size = 16 + far.length * 4;
  assert.equal(sniffQuickReplyMime(Uint8Array.from([0, 0, size >> 8, size & 0xff, ...text("ftyp"), ...text("XXXX"), 0, 0, 0, 0,
    ...far.flatMap(text)])), null);
});

test("имя для клиента: без пути и запрещённых знаков, расширение по настоящему типу, повторы нумеруются", () => {
  assert.equal(quickReplyFileName("Фото 1.JPG", "image/jpeg"), "Фото 1.jpg");
  assert.equal(quickReplyFileName("../папка/ролик?.mp4", "video/mp4"), "ролик.mp4");
  assert.equal(quickReplyFileName("снимок.png", "image/jpeg"), "снимок.png.jpg", "расширение не совпало с типом");
  assert.equal(quickReplyFileName("   .pdf", "application/pdf"), "document.pdf");
  assert.equal(quickReplyFileName(`${"а".repeat(300)}.mp4`, "video/mp4").length, 100);
  assert.equal(quickReplyUniqueName("фото.jpg", ["другое.jpg"]), "фото.jpg");
  assert.equal(quickReplyUniqueName("Фото.jpg", ["фото.jpg", "ФОТО 2.jpg"]), "Фото 3.jpg");
  assert.equal(quickReplyUniqueName(`${"б".repeat(96)}.jpg`, [`${"б".repeat(96)}.jpg`]).length, 100);
});

test("проверка до загрузки и до сохранения называет причину", () => {
  assert.equal(quickReplyFileProblem({ name: "a.mp4", size: QUICK_REPLY_FILE_MAX_BYTES }), null);
  assert.match(quickReplyFileProblem({ name: "a.mp4", size: QUICK_REPLY_FILE_MAX_BYTES + 1 }), /30 МБ/u);
  assert.match(quickReplyFileProblem({ name: "a.MOV", size: 5 }), /MP4/u);
  assert.match(quickReplyFileProblem({ name: "a.docx", size: 5 }), /PDF/u);
  assert.match(quickReplyFileProblem({ name: "a.jpg", size: 0 }), /пустой/u);
  const file = (byteSize) => ({ byteSize });
  assert.equal(quickReplyPackageProblem({ title: "Вуз", body: "", files: [file(1)] }), null);
  assert.equal(quickReplyPackageProblem({ title: "Вуз", body: "Текст", files: [] }), null);
  assert.ok(quickReplyPackageProblem({ title: " ", body: "Текст", files: [] }));
  assert.ok(quickReplyPackageProblem({ title: "Вуз", body: "  ", files: [] }));
  assert.ok(quickReplyPackageProblem({ title: "Вуз", body: "", files: Array.from({ length: 21 }, () => file(1)) }));
  assert.ok(quickReplyPackageProblem({ title: "Вуз", body: "", files: [file(30_000_000), file(30_000_000), file(30_000_000), file(10_000_001)] }));
});

test("что лежит в пакете, одной строкой", () => {
  const file = (mime) => ({ mime });
  assert.equal(quickReplyFilesSummary([]), "");
  assert.equal(quickReplyFilesSummary([file("image/jpeg"), file("video/mp4"), file("image/png"), file("application/pdf")]), "2 фото · 1 видео · PDF");
});

test("список пакетов читается терпимо: лишние ключи не мешают, непонятные пакеты и файлы пропускаются", () => {
  assert.equal(parseQuickReplyPackages(null), null);
  assert.equal(parseQuickReplyPackages({ canEdit: true }), null);
  const linkCode = "0123456789abcdef".repeat(2); // выдуманный код ссылки
  const parsed = parseQuickReplyPackages({
    canEdit: true, extra: 1,
    packages: [
      {
        id: "a", source: "shared", title: " Вуз ", body: "Текст", version: 2, extra: true,
        files: [
          { id: "f1", name: "v.mp4", mime: "video/mp4", byteSize: 12_000_000, sendable: true, link: linkCode },
          { id: "f2", name: "a.zip", mime: "application/zip", byteSize: 1, sendable: true },
          { id: "f3", name: "b.jpg", mime: "image/jpeg", byteSize: 1, sendable: false, link: "../секрет" },
        ],
      },
      { id: "b", source: "чужой", title: "?", body: "", version: 1, files: [] },
      { id: "c", source: "own", title: "  ", body: "", version: 1, files: [] },
      null,
    ],
    hidden: [{ id: "h", title: "Убранный", version: 1 }, { id: 5 }],
  });
  assert.equal(parsed.canEdit, true);
  assert.equal(parsed.canEditShared, false);
  assert.deepEqual(parsed.packages.map((pack) => [pack.id, pack.title, pack.files.map((file) => [file.id, file.link])]), [
    ["a", "Вуз", [["f1", linkCode], ["f3", null]]],
  ]);
  assert.deepEqual(parsed.hidden, [{ id: "h", title: "Убранный", version: 1 }]);
});

function harness(who, { scan, rpcError } = {}) {
  const calls = [];
  const rpc = async (name, args) => {
    calls.push([name, args]);
    if (rpcError?.[name]) return { data: null, error: { code: rpcError[name] } };
    if (name === "quick_replies_blob_reserve_v1") return { data: { id: ID(50), byte_size: args.p_byte_size, state: "uploading", parts: [] }, error: null };
    return { data: {}, error: null };
  };
  const client = { schema: () => ({ rpc }) };
  const dependencies = {
    authorize: async () => (who ? { status: "authorized", actor: who } : { status: "anonymous", actor: null }),
    createUserClient: async () => client,
    createServiceClient: () => client,
    scanFile: scan ?? (async () => ({})),
    storePart: async (organization, blob, index, bytes) => { calls.push(["storePart", { index, length: bytes.length }]); },
    blobStream: async () => new Blob([]).stream(),
  };
  return { calls, dependencies };
}

function upload({ head = MP4, size, name = "Ролик о вузе.mp4", origin = "https://crm.test" } = {}) {
  const bytes = size ? Buffer.concat([Buffer.from(head), Buffer.alloc(size - head.length)]) : head;
  const form = new FormData();
  form.set("file", new File([bytes], name));
  return new Request("https://crm.test/api/v3/quick-replies/uploads", { method: "POST", body: form, headers: origin ? { origin } : {} });
}

test("загрузка файла пакета: проверка на вирусы, части в хранилище и место файла в ответе", async () => {
  const { calls, dependencies } = harness(SALES);
  const response = await createQuickReplyUploadHandler(dependencies)(upload({ size: 17_000_000 }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { uploaded: { blobId: ID(50), name: "Ролик о вузе.mp4", mime: "video/mp4", byteSize: 17_000_000 } });
  assert.deepEqual(calls.map(([name]) => name), [
    "quick_replies_blob_reserve_v1", "storePart", "storePart", "storePart", "kb_storage_verified_v1",
  ], "пакет не сохраняется: это отдельная команда");
  assert.equal(calls[0][1].p_membership_id, SALES.membershipId);
});

test("загрузка файла пакета отказывает до записи: чужая роль, чужой сайт, не тот тип, больше 30 МБ, вирус", async () => {
  const cases = [
    [null, {}, 401],
    [CURATOR, {}, 403],
    [actor({ systemRole: "admin", presentationRole: "sales" }), {}, 403],
    [SALES, { origin: null }, 403],
    [SALES, { head: ftyp("qt  ", "qt  "), name: "a.mp4" }, 400],
    [SALES, { head: Uint8Array.from(text("<svg>не фото</svg>")), name: "a.jpg" }, 400],
    [SALES, { size: QUICK_REPLY_FILE_MAX_BYTES + 1 }, 413],
  ];
  for (const [who, request, status] of cases) {
    const { calls, dependencies } = harness(who);
    assert.equal((await createQuickReplyUploadHandler(dependencies)(upload(request))).status, status, `status ${status}`);
    assert.deepEqual(calls, []);
  }
  const { calls, dependencies } = harness(SALES, { scan: async () => { throw new ClamdScanError("infected"); } });
  assert.equal((await createQuickReplyUploadHandler(dependencies)(upload())).status, 422);
  assert.deepEqual(calls, []);
});

test("просмотр файла пакета отдаёт его тип и имя без кэша, а видео — подписанной ссылкой", async () => {
  const file = (name, mime) => ({ title: "Пример", name, mime, blob: { id: ID(50), byte_size: 4, state: "ready" } });
  const view = async (data) => {
    const signed = [];
    const { dependencies } = harness(SALES);
    dependencies.createUserClient = async () => ({ schema: () => ({ rpc: async () => ({ data, error: null }) }) });
    dependencies.videoUrl = async (organization, blob, name) => { signed.push([blob.id, name]); return "https://storage.example.invalid/sign/video"; };
    const response = await createQuickReplyFileViewHandler(dependencies)(new Request("https://crm.test/x"), { params: Promise.resolve({ nodeId: ID(60) }) });
    return { response, signed };
  };
  const photo = await view(file("Фото.jpg", "image/jpeg"));
  assert.equal(photo.response.status, 200);
  assert.equal(photo.response.headers.get("content-type"), "image/jpeg");
  assert.equal(photo.response.headers.get("cache-control"), "no-store");
  assert.equal(photo.response.headers.get("content-disposition"), "inline; filename=\"file.jpeg\"; filename*=UTF-8''%D0%A4%D0%BE%D1%82%D0%BE.jpg");
  assert.deepEqual(photo.signed, []);
  const video = await view(file("Ролик.mp4", "video/mp4"));
  assert.equal(video.response.status, 302);
  assert.equal(video.response.headers.get("location"), "https://storage.example.invalid/sign/video");
  assert.equal(video.response.headers.get("cache-control"), "no-store");
  assert.deepEqual(video.signed, [[ID(50), "Ролик.mp4"]]);
});

test("«Смотреть как» показывает видео потоком и не кладёт копию для ссылки", async () => {
  const data = { title: "Пример", name: "Ролик.mp4", mime: "video/mp4", blob: { id: ID(50), byte_size: 4, state: "ready" } };
  const { dependencies } = harness({ ...SALES, viewOnly: true });
  dependencies.createUserClient = async () => ({ schema: () => ({ rpc: async () => ({ data, error: null }) }) });
  dependencies.videoUrl = async () => { throw new Error("must not be called"); };
  dependencies.blobStream = async () => new Response("abcd").body;
  const response = await createQuickReplyFileViewHandler(dependencies)(new Request("https://crm.test/x"), { params: Promise.resolve({ nodeId: ID(60) }) });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "video/mp4");
  assert.equal(await response.text(), "abcd");
});

test("новый путь загрузки открыт прокси, а соседние — нет", () => {
  assert.equal(isConnectedPlatformApi("/api/v3/quick-replies/uploads"), true);
  assert.equal(isConnectedPlatformApi("/api/v3/quick-replies/uploads/x"), false);
  assert.equal(isConnectedPlatformApi("/api/v3/quick-replies"), false);
});

// Одни и те же пределы живут в TypeScript (экран, загрузка, чат) и в базе (506, 461): расхождение ловится здесь.
test("пределы и типы файлов TypeScript и базы совпадают", () => {
  const sql = (name) => readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");
  const packages = sql("506_platform_quick_reply_packages.sql");
  const value = (source, name) => Number(new RegExp(`${name}\\(\\)[^$]*\\$\\$\\s*SELECT (\\d+)`, "u").exec(source)?.[1]);
  assert.equal(value(packages, "quick_reply_file_max_bytes"), QUICK_REPLY_FILE_MAX_BYTES);
  assert.equal(value(packages, "quick_reply_package_max_bytes"), QUICK_REPLY_PACKAGE_MAX_BYTES);
  assert.equal(value(packages, "quick_reply_package_max_files"), QUICK_REPLY_PACKAGE_MAX_FILES);
  assert.equal(value(sql("461_platform_quick_replies_editing.sql"), "quick_reply_pdf_max_bytes"), QUICK_REPLY_ATTACH_MAX_BYTES);
  const mimes = /allowed_mime_types = ARRAY\[([^\]]+)\]/u.exec(packages)?.[1].match(/'[^']+'/gu).map((item) => item.slice(1, -1));
  assert.deepEqual([...mimes].sort(), [...QUICK_REPLY_FILE_MIMES].sort());
});
