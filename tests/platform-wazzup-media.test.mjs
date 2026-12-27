// WhatsApp media from Wazzup (src/lib/server/platform-wazzup-media.ts, migration 423): the download guard, the type by content and
// the whole claim -> download -> scan -> store -> finish pass against a recording fake database, fake network and fake scanner.
// No Wazzup, no Supabase, no ClamAV, no network. Everything is synthetic. Run with:
// node --conditions=react-server --experimental-strip-types --test tests/platform-wazzup-media.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { ClamdScanError } from "../src/lib/server/clamd-malware-scanner.ts";
import { runWazzupAvatarFetch, WAZZUP_AVATAR_MAX_BYTES } from "../src/lib/server/platform-wazzup-avatar.ts";
import {
  classifyWazzupMedia,
  parseWazzupAvatarUrl,
  parseWazzupMediaUrl,
  runWazzupMediaFetch,
  WAZZUP_MEDIA_MAX_BYTES,
  wazzupMediaFileName,
} from "../src/lib/server/platform-wazzup-media.ts";
import { v3InboxCaptionWithoutPlaceholder, v3InboxMediaPreviewKind, v3InboxMediaTitle } from "../src/lib/v3/inbox-media-view.ts";

const ORG = "77700000-0000-4000-8000-000000000001";
const WORK = "77700000-0000-4000-8000-0000000000a1";
const ATTEMPT = "77700000-0000-4000-8000-0000000000a2";
const MEDIA = "77700000-0000-4000-8000-0000000000a3";
const OBJECT = `ab/${"c".repeat(62)}`;
const ENV = {
  EVO_PLATFORM_WAZZUP_INGRESS_ENABLED: "1",
  EVO_PLATFORM_ORGANIZATION_ID: ORG,
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  EVO_PLATFORM_SUPABASE_SECRET_KEY: "sb_secret_wazzup_media_key_0001",
};
const GOOD_URL = "https://store.wazzup24.com/a1b2c3/file?filename=pic.was";

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const OGG = Uint8Array.from([...Buffer.from("OggS"), 0, 2, 0, 0]);
const MP4 = Uint8Array.from([0, 0, 0, 24, ...Buffer.from("ftypisom"), 0, 0, 0, 0]);
const PDF = Uint8Array.from(Buffer.from("%PDF-1.7\n%synthetic"));
const ZIP = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 20, 0, 0, 0]);
const HTML = Uint8Array.from(Buffer.from("<html><script>alert(1)</script></html>"));

test("only https Wazzup hosts without credentials or odd ports may be fetched", () => {
  assert.ok(parseWazzupMediaUrl(GOOD_URL));
  assert.ok(parseWazzupMediaUrl("https://api.wazzup24.ru/x/y"));
  assert.ok(parseWazzupMediaUrl("https://wazzup24.com/x/yz"));
  for (const bad of [
    "http://store.wazzup24.com/a/b/c",
    "https://store.wazzup24.com.evil.example/a/b",
    "https://evilwazzup24.com/a/b/c/d",
    "https://127.0.0.1/a/b/c/d/e",
    "https://[::1]/a/b/c/d/e/f",
    "https://user:pw@store.wazzup24.com/a/b/c",
    "https://store.wazzup24.com:8443/a/b/c",
    "https://169.254.169.254/latest/meta-data",
    "ftp://store.wazzup24.com/a/b/c/d",
    "not a url at all",
    "",
    42,
    null,
    `https://store.wazzup24.com/${"a".repeat(2100)}`,
  ]) assert.equal(parseWazzupMediaUrl(bad), null, String(bad));
});

test("the type comes from the content, and a mismatch with the kind Wazzup announced is refused", () => {
  assert.deepEqual(classifyWazzupMedia(JPEG, "application/octet-stream", "image")?.mime, "image/jpeg");
  assert.equal(classifyWazzupMedia(PNG, null, "image")?.mime, "image/png");
  assert.equal(classifyWazzupMedia(OGG, "audio/ogg; codecs=opus", "audio")?.mime, "audio/ogg");
  assert.equal(classifyWazzupMedia(MP4, "video/mp4", "video")?.mime, "video/mp4");
  assert.equal(classifyWazzupMedia(PDF, null, "document")?.kind, "pdf");
  // Audio inside MP4 (m4a from iPhone) is audio the chat player can play, never video.
  assert.deepEqual(classifyWazzupMedia(MP4, null, "audio"), { kind: "audio", mime: "audio/mp4", extension: "m4a" });
  assert.equal(classifyWazzupMedia(ZIP, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "document")?.mime, "application/octet-stream");
  // Refused: an image announced but a PDF delivered, HTML in any wrapper, a zip announced as a photo, unknown bytes, empty.
  assert.equal(classifyWazzupMedia(PDF, null, "image"), null);
  assert.equal(classifyWazzupMedia(HTML, "image/png", "image"), null);
  assert.equal(classifyWazzupMedia(JPEG, "text/html", "image"), null);
  assert.equal(classifyWazzupMedia(ZIP, null, "image"), null);
  assert.equal(classifyWazzupMedia(Uint8Array.from([1, 2, 3, 4]), null, "document"), null);
  assert.equal(classifyWazzupMedia(new Uint8Array(0), null, "document"), null);
});

test("the file name is clean and the extension follows the real type, not the link", () => {
  const url = new URL(GOOD_URL);
  const image = classifyWazzupMedia(JPEG, null, "image");
  assert.equal(wazzupMediaFileName(null, url, image, MEDIA), "pic.jpg");
  assert.equal(wazzupMediaFileName(null, new URL("https://store.wazzup24.com/a/b/c"), image, MEDIA), "foto-777000.jpg");
  const pdf = classifyWazzupMedia(PDF, null, "document");
  const evil = wazzupMediaFileName('attachment; filename="..\\/..\\/etc/passwd\u0007.pdf"', url, pdf, MEDIA);
  assert.ok(!/[\\/\u0000-\u001f]/u.test(evil) && !evil.startsWith("."), evil);
  assert.ok(evil.length <= 130);
});

/** A recording database + storage + network for one pass. */
function world({ claim, response, scan, finishState, claims = [claim] }) {
  const state = { rpc: [], uploads: [], fetched: [], scanned: 0 };
  const queue = [...claims];
  const client = {
    schema: () => ({
      rpc(name, args) {
        state.rpc.push({ name, args });
        if (name === "claim_wazzup_media_fetch_v1") {
          const next = queue.shift();
          return Promise.resolve({ data: next ? { claimed: true, ...next } : { claimed: false }, error: null });
        }
        const outcome = args.p_outcome;
        return Promise.resolve({ data: { state: finishState ?? outcome }, error: null });
      },
    }),
    storage: { from: () => ({ upload: async (name, bytes, options) => { state.uploads.push({ name, size: bytes.byteLength, options }); return { error: null }; } }) },
  };
  const dependencies = {
    environment: ENV,
    createServiceClient: () => client,
    fetch: async (input, init) => { state.fetched.push({ url: String(input), init }); return typeof response === "function" ? response(String(input)) : response; },
    scanFile: async () => { state.scanned += 1; if (scan) throw scan; return {}; },
    now: Date.now,
    maxItems: 5,
    budgetMs: 10_000,
  };
  return { state, run: () => runWazzupMediaFetch(dependencies), finishArgs: () => state.rpc.find((call) => call.name === "finish_wazzup_media_fetch_v1")?.args };
}
const claimOf = (overrides = {}) => ({ workId: WORK, attemptId: ATTEMPT, mediaId: MEDIA, objectName: OBJECT, contentUri: GOOD_URL, wazzupType: "image", ...overrides });
const ok = (bytes, headers = {}) => new Response(bytes, { status: 200, headers });

test("a photo is downloaded, scanned, stored under its private name and finished with the checked descriptor", async () => {
  const w = world({ claim: claimOf(), response: ok(JPEG, { "content-type": "application/octet-stream" }) });
  const report = await w.run();
  assert.deepEqual([report.status, report.claimed, report.archived], ["ok", 1, 1]);
  assert.equal(w.state.scanned, 1);
  assert.deepEqual(w.state.uploads.map((u) => [u.name, u.options.contentType, u.options.upsert]), [[OBJECT, "image/jpeg", false]]);
  const finish = w.finishArgs();
  assert.equal(finish.p_outcome, "archived");
  assert.deepEqual([finish.p_media_kind, finish.p_mime_type, finish.p_file_name, finish.p_size_bytes], ["image", "image/jpeg", "pic.jpg", JPEG.byteLength]);
  // No credentials go to the file host.
  assert.equal(w.state.fetched[0].init.headers.authorization ?? w.state.fetched[0].init.headers.Authorization, undefined);
  assert.equal(w.state.fetched[0].init.redirect, "manual");
});

test("a voice note and a document keep their own kind", async () => {
  const voice = world({ claim: claimOf({ wazzupType: "audio" }), response: ok(OGG, { "content-type": "audio/ogg" }) });
  await voice.run();
  assert.deepEqual([voice.finishArgs().p_media_kind, voice.finishArgs().p_mime_type], ["audio", "audio/ogg"]);
  const doc = world({ claim: claimOf({ wazzupType: "document" }), response: ok(ZIP, { "content-disposition": "attachment; filename*=UTF-8''%D0%94%D0%BE%D0%B3%D0%BE%D0%B2%D0%BE%D1%80.docx" }) });
  await doc.run();
  assert.deepEqual([doc.finishArgs().p_media_kind, doc.finishArgs().p_mime_type, doc.finishArgs().p_file_name], ["file", "application/octet-stream", "Договор.docx"]);
});

test("a file that fails any check never reaches the bucket and is finished with a bounded word", async () => {
  const infected = world({ claim: claimOf(), response: ok(JPEG), scan: new ClamdScanError("infected") });
  assert.equal((await infected.run()).terminal, 1);
  assert.equal(infected.state.uploads.length, 0);
  assert.equal(infected.finishArgs().p_error_code, "infected");

  const scannerDown = world({ claim: claimOf(), response: ok(JPEG), scan: new ClamdScanError("unavailable") });
  assert.equal((await scannerDown.run()).retryable, 1);
  assert.equal(scannerDown.state.uploads.length, 0);

  const wrongKind = world({ claim: claimOf(), response: ok(PDF) });
  await wrongKind.run();
  assert.deepEqual([wrongKind.finishArgs().p_outcome, wrongKind.finishArgs().p_error_code], ["terminal_error", "unsupported-type"]);
  assert.equal(wrongKind.state.scanned, 0);

  const html = world({ claim: claimOf(), response: ok(HTML, { "content-type": "image/png" }) });
  await html.run();
  assert.equal(html.finishArgs().p_outcome, "terminal_error");

  const huge = world({ claim: claimOf(), response: ok(JPEG, { "content-length": String(WAZZUP_MEDIA_MAX_BYTES + 1) }) });
  await huge.run();
  assert.equal(huge.finishArgs().p_error_code, "too-large");

  // The limit is the 50 MB bucket limit, not the 25 MB portal upload limit.
  assert.equal(WAZZUP_MEDIA_MAX_BYTES, 50 * 1024 * 1024);

  const busy = world({ claim: claimOf(), response: new Response("x", { status: 503 }) });
  await busy.run();
  assert.deepEqual([busy.finishArgs().p_outcome, busy.finishArgs().p_error_code], ["retryable_error", "provider-busy"]);

  const gone = world({ claim: claimOf(), response: new Response("x", { status: 404 }) });
  await gone.run();
  assert.deepEqual([gone.finishArgs().p_outcome, gone.finishArgs().p_error_code], ["terminal_error", "link-unavailable"]);
});

test("a link to a foreign host is never fetched, and a redirect off the Wazzup hosts is refused", async () => {
  const foreign = world({ claim: claimOf({ contentUri: "https://attacker.example/file.jpg" }), response: ok(JPEG) });
  await foreign.run();
  assert.equal(foreign.state.fetched.length, 0);
  assert.equal(foreign.finishArgs().p_error_code, "link-refused");

  const redirect = world({
    claim: claimOf(),
    response: (url) => (url.startsWith("https://store.wazzup24.com")
      ? new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest" } })
      : ok(JPEG)),
  });
  await redirect.run();
  assert.equal(redirect.state.fetched.length, 1);
  assert.equal(redirect.finishArgs().p_error_code, "redirect-refused");

  const inside = world({
    claim: claimOf(),
    response: (url) => (url === GOOD_URL
      ? new Response(null, { status: 302, headers: { location: "https://cdn.wazzup24.com/real" } })
      : ok(JPEG)),
  });
  assert.equal((await inside.run()).archived, 1);
  assert.equal(inside.state.fetched.length, 2);
});

test("the pass is quiet when the stop is closed or there is nothing to do, and respects the item limit", async () => {
  const w = world({ claim: claimOf(), response: ok(JPEG) });
  const off = await runWazzupMediaFetch({ environment: { ...ENV, EVO_PLATFORM_WAZZUP_INGRESS_ENABLED: "0" }, createServiceClient: () => { throw new Error("must not be built"); } });
  assert.equal(off.status, "disabled");
  const idle = world({ claim: null, claims: [], response: ok(JPEG) });
  assert.equal((await idle.run()).status, "idle");
  assert.equal(w.state.rpc.length, 0);
  const many = world({ claim: null, claims: Array.from({ length: 9 }, () => claimOf()), response: () => ok(JPEG) });
  assert.equal((await many.run()).claimed, 5);
});

test("the chat shows a ready photo, voice note and video in place and keeps files as links", () => {
  const ready = { state: "available", mimeType: "image/jpeg" };
  assert.equal(v3InboxMediaPreviewKind(ready), "image");
  assert.equal(v3InboxMediaPreviewKind({ state: "available", mimeType: "audio/ogg" }), "audio");
  assert.equal(v3InboxMediaPreviewKind({ state: "available", mimeType: "video/mp4" }), "video");
  assert.equal(v3InboxMediaPreviewKind({ state: "available", mimeType: "application/pdf" }), "file");
  assert.equal(v3InboxMediaPreviewKind({ state: "processing", mimeType: null }), "file");
  assert.equal(v3InboxMediaPreviewKind({ state: "unavailable", mimeType: "image/jpeg" }), "file");
});

test("the placeholder line disappears only when the attachment itself is shown, the customer's caption stays", () => {
  const placeholder = "📎 Фото — откройте в WhatsApp продаж";
  assert.equal(v3InboxCaptionWithoutPlaceholder(placeholder, true), "");
  assert.equal(v3InboxCaptionWithoutPlaceholder(`${placeholder}\nпаспорт, вторая страница`, true), "паспорт, вторая страница");
  assert.equal(v3InboxCaptionWithoutPlaceholder(placeholder, false), placeholder);
  assert.equal(v3InboxCaptionWithoutPlaceholder("Обычный текст", true), "Обычный текст");
});

test("a photo, a voice note and a video are named by their kind; only documents and unfinished items show the file name", () => {
  const media = (mimeType, fileName, kindLabel, state = "available") => ({ state, mimeType, fileName, kindLabel });
  assert.deepEqual(v3InboxMediaTitle(media("image/jpeg", "6bbfa566-b338.jpg", "Изображение")), { text: "Изображение", showFileName: false });
  assert.deepEqual(v3InboxMediaTitle(media("audio/mp4", "golos-9baaef.m4a", "Аудио")), { text: "Аудио", showFileName: false });
  assert.deepEqual(v3InboxMediaTitle(media("video/mp4", "video-1.mp4", "Видео")), { text: "Видео", showFileName: false });
  assert.deepEqual(v3InboxMediaTitle(media("application/pdf", "Договор.pdf", "PDF")), { text: "Договор.pdf", showFileName: true });
  assert.deepEqual(v3InboxMediaTitle(media("application/octet-stream", null, "Файл")), { text: "Файл", showFileName: true });
  // Not yet downloaded: no preview, so the row keeps its name line (the kind until the file arrives).
  assert.deepEqual(v3InboxMediaTitle(media(null, null, "Файл", "processing")), { text: "Файл", showFileName: true });
});

// ---------------------------------------------------------------- profile photos (platform-wazzup-avatar.ts, migration 482)

const AVATAR_URL = "https://store.wazzup24.com/synthetic/avatar";
const CHAT = "77700000-0000-4000-8000-0000000000b1";
const LEASE = "77700000-0000-4000-8000-0000000000b2";
const PHOTO_OBJECT = `cd/${"e".repeat(62)}`;
const OLD_OBJECT = `ab/${"f".repeat(62)}`;

test("a profile photo link may only be https on store.wazzup24.com, without credentials or an odd port", () => {
  assert.ok(parseWazzupAvatarUrl(AVATAR_URL));
  assert.ok(parseWazzupAvatarUrl("https://store.wazzup24.com:443/a/b"));
  for (const bad of [
    "https://api.wazzup24.com/synthetic/avatar",
    "https://cdn.wazzup24.ru/synthetic/avatar",
    "https://wazzup24.com/synthetic/avatar",
    "https://store.wazzup24.com.evil.example/a",
    "http://store.wazzup24.com/a",
    "https://store.wazzup24.com:8443/a",
    "https://user:pw@store.wazzup24.com/a",
    "https://127.0.0.1/a",
    "https://scontent.cdninstagram.com/a",
    "",
    null,
  ]) assert.equal(parseWazzupAvatarUrl(bad), null, String(bad));
});

const photoClaim = (overrides = {}) => ({ conversationId: CHAT, leaseId: LEASE, objectName: PHOTO_OBJECT, contentUri: AVATAR_URL, ...overrides });

/** A recording database + storage + network for one photo pass. */
function photoWorld({ claims = [photoClaim()], response = () => ok(JPEG), scan, upload, finish, previous = null, ...overrides } = {}) {
  const state = { rpc: [], uploads: [], removed: [], fetched: [], scanned: 0 };
  const queue = [...claims];
  const client = {
    schema(schema) {
      assert.equal(schema, "platform");
      return {
        rpc(name, args) {
          state.rpc.push({ name, args });
          if (name === "claim_wazzup_avatar_fetch_v1") {
            const next = queue.shift();
            return Promise.resolve({ data: next ? { claimed: true, ...next } : { claimed: false }, error: null });
          }
          assert.equal(name, "finish_wazzup_avatar_fetch_v1");
          if (finish) return Promise.resolve(finish);
          const stored = args.p_outcome === "stored";
          return Promise.resolve({ data: { state: args.p_outcome, previousObjectName: stored ? previous : null }, error: null });
        },
      };
    },
    storage: {
      from(bucket) {
        assert.equal(bucket, "platform-whatsapp-media");
        return {
          upload: async (name, bytes, options) => { state.uploads.push({ name, size: bytes.byteLength, options }); return { error: upload ?? null }; },
          remove: async (names) => { state.removed.push(...names); return { error: null }; },
        };
      },
    },
  };
  const dependencies = {
    environment: ENV,
    createServiceClient: () => client,
    fetch: async (input) => { state.fetched.push(String(input)); return response(String(input)); },
    scanFile: async () => { state.scanned += 1; if (scan) throw scan; return {}; },
    ...overrides,
  };
  const finishes = () => state.rpc.filter((call) => call.name === "finish_wazzup_avatar_fetch_v1").map((call) => call.args);
  return { state, finishes, run: () => runWazzupAvatarFetch(dependencies) };
}

test("a photo is downloaded, checked by its content, scanned, stored privately and the replaced copy is removed", async () => {
  const w = photoWorld({ previous: OLD_OBJECT, response: () => ok(PNG, { "content-type": "application/octet-stream" }) });
  const report = await w.run();
  assert.deepEqual(report, { status: "ok", claimed: 1, stored: 1, retryable: 0, refused: 0 });
  assert.equal(w.state.scanned, 1);
  assert.deepEqual(w.state.fetched, [AVATAR_URL]);
  assert.deepEqual(w.state.uploads.map((u) => [u.name, u.size, u.options.contentType, u.options.upsert]), [[PHOTO_OBJECT, PNG.byteLength, "image/png", true]]);
  assert.deepEqual(w.finishes(), [{
    p_organization_id: ORG, p_conversation_id: CHAT, p_lease_id: LEASE,
    p_outcome: "stored", p_error_code: null, p_mime_type: "image/png", p_size_bytes: PNG.byteLength,
  }]);
  assert.deepEqual(w.state.removed, [OLD_OBJECT]);
  // The report is safe to log: counters and a word, no link and no object name.
  assert.ok(!JSON.stringify(report).includes("synthetic") && !JSON.stringify(report).includes(PHOTO_OBJECT));

  const same = photoWorld({ previous: PHOTO_OBJECT });
  await same.run();
  assert.deepEqual(same.state.removed, [], "the object in use is never removed");
});

test("a photo that fails any check never reaches the bucket and is finished with a bounded word", async () => {
  const tooBig = new Uint8Array(WAZZUP_AVATAR_MAX_BYTES + 1);
  tooBig.set([0xff, 0xd8, 0xff]);
  const redirectTo = (location) => (url) => (url === AVATAR_URL ? new Response(null, { status: 302, headers: { location } }) : ok(JPEG));
  const cases = [
    ["foreign host", { claims: [photoClaim({ contentUri: "https://attacker.example/a.jpg" })] }, "refused", "link-refused"],
    ["another Wazzup host", { claims: [photoClaim({ contentUri: "https://api.wazzup24.com/a" })] }, "refused", "link-refused"],
    ["redirect off the photo host", { response: redirectTo("https://api.wazzup24.com/real") }, "refused", "redirect-refused"],
    ["redirect to an internal address", { response: redirectTo("http://169.254.169.254/latest") }, "refused", "redirect-refused"],
    ["declared too large", { response: () => ok(JPEG, { "content-length": String(WAZZUP_AVATAR_MAX_BYTES + 1) }) }, "refused", "too-large"],
    ["really too large", { response: () => ok(tooBig) }, "refused", "too-large"],
    ["a PDF", { response: () => ok(PDF) }, "refused", "unsupported-type"],
    ["HTML named as a picture", { response: () => ok(HTML, { "content-type": "image/png" }) }, "refused", "unsupported-type"],
    ["infected", { scan: new ClamdScanError("infected") }, "refused", "infected"],
    ["scanner down", { scan: new ClamdScanError("unavailable") }, "retry", "scan-unavailable"],
    ["link expired", { response: () => new Response("x", { status: 404 }) }, "refused", "link-unavailable"],
    ["host busy", { response: () => new Response("x", { status: 503 }) }, "retry", "provider-busy"],
    ["bucket refused the upload", { upload: { message: "made-up" } }, "retry", "storage"],
  ];
  for (const [label, options, outcome, code] of cases) {
    const w = photoWorld(options);
    const report = await w.run();
    assert.deepEqual([w.finishes()[0].p_outcome, w.finishes()[0].p_error_code, w.finishes()[0].p_mime_type], [outcome, code, null], label);
    assert.equal(w.state.uploads.length, label.startsWith("bucket") ? 1 : 0, label);
    assert.deepEqual([report.stored, outcome === "refused" ? report.refused : report.retryable], [0, 1], label);
    assert.equal(w.state.removed.length, 0, label);
  }
  // Exactly the limit is still a photo.
  const atLimit = photoWorld({ response: () => ok(tooBig.subarray(0, WAZZUP_AVATAR_MAX_BYTES)) });
  assert.equal((await atLimit.run()).stored, 1);
  // A redirect that stays on the photo host is followed.
  const inside = photoWorld({ response: redirectTo("https://store.wazzup24.com/synthetic/real") });
  assert.equal((await inside.run()).stored, 1);
  assert.equal(inside.state.fetched.length, 2);
});

test("the photo pass is quiet behind the emergency stop, bounded per call and never throws", async () => {
  const stopped = photoWorld({ environment: { ...ENV, EVO_PLATFORM_WAZZUP_INGRESS_ENABLED: "0" } });
  assert.deepEqual(await stopped.run(), { status: "disabled", claimed: 0, stored: 0, retryable: 0, refused: 0 });
  assert.equal(stopped.state.rpc.length, 0);

  const empty = photoWorld({ claims: [] });
  assert.equal((await empty.run()).status, "idle");

  const many = photoWorld({ claims: Array.from({ length: 6 }, () => photoClaim()), maxItems: 3 });
  assert.equal((await many.run()).claimed, 3);

  let clock = 0;
  const slow = photoWorld({ claims: [photoClaim(), photoClaim()], budgetMs: 8_000, now: () => (clock += 5_000) });
  assert.equal((await slow.run()).claimed, 1, "no new photo after the time budget");

  const rejected = photoWorld({ finish: { data: null, error: { code: "55000" } } });
  assert.equal((await rejected.run()).status, "failed");
  const broken = photoWorld({ createServiceClient: () => { throw new Error("made-up failure"); } });
  assert.equal((await broken.run()).status, "failed");
});
