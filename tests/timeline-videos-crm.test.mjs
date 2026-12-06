// «Настройки → Видео» (миграция 390, этап 2): разбор ссылки (прямой .mp4 или YouTube -> только id), ключи только из JSON пути,
// строгий разбор ответа базы, обработчик загрузки (отказы до хранения байтов, уборка объекта при сбое и повторе), проводка
// маршрута и раздела. Права, повтор и проверку объекта в Storage на стороне базы доказывает supabase/tests/platform_timeline_videos.sql.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { SECTIONS, isSectionKey } from "../src/components/staff/settings/types.ts";
import { isConnectedPlatformApi } from "../src/lib/platform-route-contract.ts";
import { TIMELINE_VIDEO_CREDIT_MAX, TIMELINE_VIDEO_MAX_BYTES } from "../src/lib/timeline-video-limits.ts";
import { parseTimelineVideoCredit, parseTimelineVideoLink, timelineVideoObjectName } from "../src/lib/timeline-video-links.ts";
import { COUNTRY_TIMELINES } from "../src/lib/portal/country-timeline.ts";
import { knownTimelineVideoKeys, parseStaffTimelineVideos, timelineVideoRows, timelineVideoSlots } from "../src/lib/timeline-videos-contract.ts";
import { createTimelineVideoUploadHandler, looksLikeMp4 } from "../src/lib/server/timeline-video-route-handlers.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const ORG = "39000000-0000-4000-8000-000000000001";
const REQ = "39000000-0000-4000-8000-0000000000aa";
const OBJ = "39000000-0000-4000-8000-0000000000bb";
const w = (ru) => ({ ru, ky: `${ru} (ky)` });
const TIMELINES = {
  cn: { name: w("Китай"), steps: [
    { order: 7, title: w("Страховка"), checklist: [{ text: w("Оплатить страховку"), links: [{ id: "a", label: w("Видео: как оплатить страховку"), video: "cn-insurance-buy" }, { id: "b", label: w("Сайт"), url: "https://example.com" }] }] },
    { order: 8, title: w("На месте"), checklist: [{ text: w("Экстренные номера"), links: [{ id: "c", label: w("Видео: как лечиться"), video: "cn-insurance-treatment" }] }, { text: w("Без ссылок") }] },
  ] },
  my: { name: w("Малайзия"), steps: [{ order: 2, title: w("Шаг"), checklist: [{ text: w("Тоже страховка"), links: [{ id: "d", label: w("Видео"), video: "cn-insurance-buy" }] }] }] },
};
const VIDEO = (over = {}) => ({
  video_key: "cn-insurance-buy", title_ru: "Как оплатить", title_ky: "Кантип төлөө", state: "published", source_kind: "youtube", object_path: null,
  external_url: null, youtube_id: "dQw4w9WgXcQ", byte_size: null, updated_at: "2026-12-03T09:00:00+00:00", updated_by_display_name: "Админ", ...over,
});

test("a pasted link is a direct https .mp4 or YouTube; YouTube keeps only the normalized id", () => {
  for (const url of ["https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10", "https://youtu.be/dQw4w9WgXcQ?si=x", "https://youtube.com/shorts/dQw4w9WgXcQ", "https://m.youtube.com/watch?v=dQw4w9WgXcQ"]) {
    assert.deepEqual(parseTimelineVideoLink(url), { kind: "youtube", youtubeId: "dQw4w9WgXcQ" }, url);
  }
  assert.deepEqual(parseTimelineVideoLink(" https://cdn.example.com/v/a.mp4?x=1 "), { kind: "mp4_url", url: "https://cdn.example.com/v/a.mp4?x=1" });
  for (const bad of ["http://cdn.example.com/a.mp4", "https://cdn.example.com/a.mov", "https://user:pw@cdn.example.com/a.mp4", "https://cdn.example.com/a.mp4#t=1",
    "https://www.youtube.com/watch?v=short", "https://vimeo.com/123", "https://www.youtube.com/embed/dQw4w9WgXcQ", "javascript:alert(1)", "", 42,
    "https://cdn.example.com/a b.mp4", "https://localhost/a.mp4"]) {
    assert.equal(parseTimelineVideoLink(bad), null, String(bad));
  }
  assert.equal(timelineVideoObjectName("cn-insurance-buy", OBJ), `timeline/cn-insurance-buy/${OBJ}.mp4`);
  assert.equal(timelineVideoObjectName("Bad Key", OBJ), null);
});

test("keys come only from the timeline JSON: one row per key with every place, then keys left only in the database", () => {
  const slots = timelineVideoSlots(TIMELINES);
  assert.deepEqual(slots.map((slot) => slot.videoKey), ["cn-insurance-buy", "cn-insurance-treatment"]);
  assert.deepEqual(slots[0].places, [
    { country: "Китай", step: 7, stepTitle: "Страховка", item: "Оплатить страховку" },
    { country: "Малайзия", step: 2, stepTitle: "Шаг", item: "Тоже страховка" },
  ]);
  assert.deepEqual([...knownTimelineVideoKeys(TIMELINES)], ["cn-insurance-buy", "cn-insurance-treatment"]);
  assert.ok(knownTimelineVideoKeys() instanceof Set, "the real parsed timelines are readable");
  const videos = parseStaffTimelineVideos({ organization_id: ORG, videos: [VIDEO(), VIDEO({ video_key: "old-one", state: "retired", source_kind: null, youtube_id: null })] }, ORG);
  const rows = timelineVideoRows(slots, videos);
  assert.deepEqual(rows.map((row) => [row.videoKey, row.inTimeline, row.video?.state ?? null]),
    [["cn-insurance-buy", true, "published"], ["cn-insurance-treatment", true, null], ["old-one", false, "retired"]]);
});

test("the staff list parser is exact: own organization, consistent source, no duplicate keys", () => {
  const ok = (videos) => parseStaffTimelineVideos({ organization_id: ORG, videos }, ORG);
  assert.equal(ok([VIDEO()]).length, 1);
  assert.equal(ok([VIDEO({ source_kind: "file", youtube_id: null, object_path: `timeline/cn-insurance-buy/${OBJ}.mp4`, byte_size: 1000 })])[0].byteSize, 1000);
  assert.equal(parseStaffTimelineVideos({ organization_id: "other", videos: [] }, ORG), null);
  for (const patch of [{ video_key: "Bad" }, { state: "draft" }, { youtube_id: null }, { source_kind: "file" }, { object_path: "elsewhere/x.mp4" },
    { external_url: "http://x.example/a.mp4" }, { title_ru: "" }, { updated_at: "yesterday" }, { byte_size: TIMELINE_VIDEO_MAX_BYTES + 1 }]) {
    assert.equal(ok([VIDEO(patch)]), null, JSON.stringify(patch));
  }
  assert.equal(ok([VIDEO(), VIDEO()]), null, "a key twice");
});

test("China path asks for the Alipay and eSIM videos: «Настройки → Видео» has a row for each, before anything is uploaded", () => {
  const rows = timelineVideoRows(timelineVideoSlots(COUNTRY_TIMELINES), []);
  const row = (key) => rows.find((entry) => entry.videoKey === key);
  for (const [key, step] of [["cn-alipay", 7], ["cn-esim", 8]]) {
    assert.ok(row(key), `${key} has a row`);
    assert.equal(row(key).inTimeline, true);
    assert.equal(row(key).video, null, `${key} waits for an upload`);
    assert.deepEqual(row(key).places.map((place) => [place.country, place.step]), [["Китай", step]]);
  }
  assert.ok(knownTimelineVideoKeys().has("cn-alipay") && knownTimelineVideoKeys().has("cn-esim"), "upload accepts the new keys");
});

test("the video author (404) is optional: written strictly, read tolerantly", () => {
  assert.equal(parseTimelineVideoCredit("  Кирилл Скидан, @s_kid_an "), "Кирилл Скидан, @s_kid_an");
  assert.equal(parseTimelineVideoCredit(""), null, "empty: no author");
  assert.equal(parseTimelineVideoCredit("   "), null);
  assert.equal(parseTimelineVideoCredit("x".repeat(TIMELINE_VIDEO_CREDIT_MAX)), "x".repeat(TIMELINE_VIDEO_CREDIT_MAX));
  for (const bad of ["x".repeat(TIMELINE_VIDEO_CREDIT_MAX + 1), "a\tb", undefined, null, 42]) assert.equal(parseTimelineVideoCredit(bad), undefined, String(bad));
  const ok = (over) => parseStaffTimelineVideos({ organization_id: ORG, videos: [VIDEO(over)] }, ORG)[0];
  assert.equal(ok({ credit: "Кирилл Скидан, @s_kid_an" }).credit, "Кирилл Скидан, @s_kid_an");
  assert.equal(ok({}).credit, null, "a database before 404 has no credit key");
  assert.equal(ok({ credit: 42 }).credit, null, "a broken author does not break the row");
  assert.equal(ok({ credit: "x".repeat(TIMELINE_VIDEO_CREDIT_MAX + 1) }).credit, null);
  // Один предел на три слоя: модуль, CHECK столбца и функция записи в миграции 404.
  const migration = read("supabase/migrations/404_platform_timeline_video_credit.sql");
  assert.match(migration, new RegExp(`char_length\\(credit\\) BETWEEN 1 AND ${TIMELINE_VIDEO_CREDIT_MAX}\\b`, "u"));
  assert.match(migration, new RegExp(`char_length\\(c\\) > ${TIMELINE_VIDEO_CREDIT_MAX}\\b`, "u"));
});

const mp4 = (size = 64) => { const bytes = new Uint8Array(size); bytes.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70], 0); return bytes; };
function harness({ gate = { data: {}, error: null }, record = { data: { video_key: "cn-insurance-buy", object_path: `timeline/cn-insurance-buy/${OBJ}.mp4`, replaced_object_path: null, replayed: false }, error: null }, authorize, store = true } = {}) {
  const log = { rpc: [], stored: [], removed: [] };
  const userClient = { schema: () => ({ rpc: async (name, args) => { log.rpc.push([name, args]); return name === "staff_timeline_videos_v1" ? gate : typeof record === "function" ? record(args) : record; } }) };
  const handler = createTimelineVideoUploadHandler({
    authorize: authorize ?? (async () => ({ organizationId: ORG, userClient })),
    knownKeys: () => new Set(["cn-insurance-buy"]),
    storeObject: async (name, bytes) => { log.stored.push([name, bytes.byteLength]); return store; },
    removeObject: async (name) => { log.removed.push(name); },
    newObjectId: () => OBJ,
  });
  return { handler, log };
}
function upload({ key = "cn-insurance-buy", type = "video/mp4", bytes = mp4(), credit = "", extra = {} } = {}) {
  const form = new FormData();
  form.set("request_id", REQ); form.set("video_key", key); form.set("title_ru", "Как оплатить"); form.set("title_ky", "Кантип төлөө");
  if (credit !== null) form.set("credit", credit);
  form.set("file", new File([bytes], "a.mp4", { type }));
  for (const [name, value] of Object.entries(extra)) form.set(name, value);
  return new Request("http://localhost/api/v3/settings/timeline-videos", { method: "POST", body: form });
}
const code = async (response) => [response.status, (await response.json()).error ?? null];

test("the upload handler refuses non-admins, wrong type, wrong signature, size and unknown keys before any bytes are stored", async () => {
  let h = harness({ authorize: async () => Response.json({ error: "timeline_video_forbidden" }, { status: 403 }) });
  assert.deepEqual(await code(await h.handler(upload())), [403, "timeline_video_forbidden"]);
  h = harness({ gate: { data: null, error: { code: "42501" } } });
  assert.deepEqual(await code(await h.handler(upload())), [403, "timeline_video_forbidden"], "the database says no: 42501");
  // Право проверяется до чтения тела: не-администратор не заставит сервер держать в памяти 50 МБ.
  let bodyRead = false;
  const stream = new ReadableStream({ pull(controller) { bodyRead = true; controller.close(); } }, { highWaterMark: 0 });
  const unread = new Request("http://localhost/api/v3/settings/timeline-videos", {
    method: "POST", body: stream, duplex: "half", headers: { "content-type": "multipart/form-data; boundary=x" },
  });
  assert.deepEqual(await code(await h.handler(unread)), [403, "timeline_video_forbidden"]);
  assert.equal(bodyRead, false, "a refused actor never streams the body");
  assert.deepEqual(h.log.stored, [], "no object for a non-admin");
  for (const [request, expected] of [
    [upload({ type: "video/quicktime" }), [415, "unsupported_mime_type"]],
    [upload({ bytes: new Uint8Array(64) }), [400, "file_signature_mismatch"]],
    [upload({ key: "cn-unknown" }), [400, "timeline_video_unknown_key"]],
    [upload({ extra: { more: "x" } }), [400, "timeline_video_invalid"]],
    [upload({ credit: null }), [400, "timeline_video_invalid"]],
    [upload({ credit: "x".repeat(TIMELINE_VIDEO_CREDIT_MAX + 1) }), [400, "timeline_video_invalid"]],
    [upload({ credit: "Кирилл\nСкидан" }), [400, "timeline_video_invalid"]],
    [new Request("http://localhost/x", { method: "POST", body: "x", headers: { "content-type": "text/plain" } }), [415, "multipart_required"]],
    [new Request("http://localhost/x", { method: "POST", body: "x", headers: { "content-type": "multipart/form-data; boundary=x", "content-length": String(TIMELINE_VIDEO_MAX_BYTES * 2) } }), [413, "file_too_large"]],
  ]) {
    h = harness();
    assert.deepEqual(await code(await h.handler(request)), expected);
    assert.deepEqual(h.log.stored, [], `nothing stored for ${expected[1]}`);
  }
  h = harness();
  assert.deepEqual(await code(await h.handler(upload({ bytes: mp4(TIMELINE_VIDEO_MAX_BYTES + 1) }))), [413, "file_too_large"]);
  assert.deepEqual(h.log.stored, []);
  assert.equal(looksLikeMp4(mp4()), true);
});

test("the upload handler records the file, removes the new object on a failed record or a replay, and the replaced one on success", async () => {
  const path = `timeline/cn-insurance-buy/${OBJ}.mp4`;
  let h = harness();
  let response = await h.handler(upload());
  assert.equal(response.status, 200);
  assert.deepEqual(h.log.stored, [[path, 64]]);
  assert.deepEqual(h.log.rpc.at(-1), ["record_timeline_video_v2", { p_organization_id: ORG, p_video_key: "cn-insurance-buy", p_title_ru: "Как оплатить",
    p_title_ky: "Кантип төлөө", p_credit: null, p_source_kind: "file", p_object_path: path, p_byte_size: 64, p_external_url: null, p_youtube_id: null, p_request_id: REQ }]);
  assert.deepEqual(h.log.removed, []);
  h = harness();
  assert.equal((await h.handler(upload({ credit: " Кирилл Скидан, @s_kid_an " }))).status, 200);
  assert.equal(h.log.rpc.at(-1)[1].p_credit, "Кирилл Скидан, @s_kid_an", "the author goes with the file");

  for (const error of [{ code: "22023" }, { code: "42501" }, { code: "XX000" }]) {
    h = harness({ record: { data: null, error } });
    response = await h.handler(upload());
    assert.ok(response.status >= 400);
    assert.deepEqual(h.log.removed, [path], `failed record (${error.code}) removes the uploaded object`);
  }
  // Обрыв после возможного коммита: объект остаётся, иначе опубликованный ролик вёл бы в пустоту.
  for (const record of [{ data: null, error: { code: "" }, status: 0 }, { data: null, error: { message: "Bad gateway" }, status: 502 },
    { data: { unexpected: true }, error: null }, () => { throw new Error("socket"); }]) {
    h = harness({ record });
    assert.equal((await h.handler(upload())).status, 503);
    assert.deepEqual(h.log.removed, [], "an unknown outcome keeps the uploaded object");
  }
  h = harness({ store: false });
  assert.deepEqual(await code(await h.handler(upload())), [503, "storage_unavailable"]);
  assert.equal(h.log.rpc.some(([name]) => name.startsWith("record_timeline_video")), false, "no record without a stored object");

  const first = `timeline/cn-insurance-buy/39000000-0000-4000-8000-0000000000cc.mp4`;
  h = harness({ record: { data: { video_key: "cn-insurance-buy", object_path: first, replaced_object_path: null, replayed: true }, error: null } });
  response = await h.handler(upload());
  assert.deepEqual(await response.json(), { video_key: "cn-insurance-buy", replayed: true });
  assert.deepEqual(h.log.removed, [path], "a replay keeps the first object and drops this one");

  h = harness({ record: { data: { video_key: "cn-insurance-buy", object_path: path, replaced_object_path: first, replayed: false }, error: null } });
  assert.equal((await h.handler(upload())).status, 200);
  assert.deepEqual(h.log.removed, [first], "the replaced object leaves the public bucket");
});

test("route contract, route file, settings section and server actions are wired; UI files stay small and token-only", () => {
  assert.equal(isConnectedPlatformApi("/api/v3/settings/timeline-videos"), true);
  assert.equal(isConnectedPlatformApi("/api/v3/settings/timeline-videos/x"), false);
  const route = read("src/app/api/v3/settings/timeline-videos/route.ts");
  assert.match(route, /export const runtime = "nodejs";/u);
  assert.match(route, /export const POST = createTimelineVideoUploadHandler\(\);/u);
  // «Видео» — раздел настроек сразу после «Портала студента» («Факты» перед ним с 07.12.2026 живут в «Базе знаний»).
  assert.equal(isSectionKey("videos"), true);
  const keys = SECTIONS.map((entry) => entry.key);
  assert.equal(keys.indexOf("videos"), keys.indexOf("students") + 1);
  const page = read("src/app/(staff)/settings/page.tsx");
  assert.match(page, /const timelineVideosRead = section === "videos" \? readTimelineVideos\(actor\) : Promise\.resolve\(undefined\);/u);
  assert.ok(page.indexOf("const timelineVideosRead") > page.indexOf('if (actor.systemRole !== "admin")'), "read only after the non-Admin early return");
  assert.match(read("src/components/staff/settings-next/SettingsSection.tsx"), /section === "videos" && props\.timelineVideos\) return <TimelineVideosNext \{\.\.\.props\.timelineVideos\} \/>/u);
  const actions = read("src/lib/timeline-video-actions.ts");
  assert.match(actions, /^"use server";/u);
  assert.equal((actions.match(/if \(isStaffPreview\(actor\)\) return \{ status: "forbidden" \};/gu) ?? []).length, 2, "both actions refuse role preview");
  assert.match(actions, /knownTimelineVideoKeys\(\)\.has\(videoKey\)/u, "a link or titles only for keys from the timeline JSON");
  assert.match(read("src/lib/server/timeline-video-route-handlers.ts"), /ClamAV здесь намеренно не вызывается/u);
  for (const file of ["src/components/staff/settings-next/TimelineVideosNext.tsx", "src/components/staff/settings-next/timeline-video-columns.tsx",
    "src/components/staff/settings/TimelineVideoForm.tsx", "src/components/staff/settings/TimelineVideoRetire.tsx"]) {
    const text = read(file);
    assert.ok(text.split("\n").length <= 150, `${file} is over 150 lines`);
    assert.doesNotMatch(text, /#[0-9a-f]{3,8}\b/iu, `${file}: tokens, not hex`);
    assert.doesNotMatch(text, />\s*\{[^{}]*videoKey\}|label=\{[^{}]*videoKey\}|title=\{[^{}]*videoKey\}/u, `${file}: the key never goes on screen`);
  }
});
