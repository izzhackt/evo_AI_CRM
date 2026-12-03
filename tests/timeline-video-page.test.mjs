// Публичная страница обучающего ролика `/videos/<ключ>` (миграция 390, Р1 03.12.2026, этап 3): строгий разбор ответа
// `portal_timeline_videos_v1`, адрес файла только из нашего бакета и шаблона, YouTube только youtube-nocookie, язык из
// `?lang`, разметка страницы. Исключение прокси и шаблон маршрута проверяет tests/app-links.test.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { PORTAL_DICTIONARIES } from "../src/lib/portal/i18n.ts";
import {
  findPublishedTimelineVideo,
  timelineVideoLang,
  timelineVideoPlayback,
  timelineVideoPublicUrl,
  youtubeNocookieEmbedUrl,
} from "../src/lib/timeline-video-player.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const SUPABASE = "https://supabase.example.test";
const OBJECT = "timeline/cn-insurance-buy/39000000-0000-4000-8000-0000000000bb.mp4";
const ROW = (over = {}) => ({
  video_key: "cn-insurance-buy", title_ru: "Как оплатить страховку", title_ky: "Камсыздандырууну кантип төлөө",
  source_kind: "file", object_path: OBJECT, external_url: null, youtube_id: null, ...over,
});

test("public URL: only our bucket and our object name pattern", () => {
  assert.equal(timelineVideoPublicUrl(OBJECT, `${SUPABASE}/`), `${SUPABASE}/storage/v1/object/public/portal-videos/${OBJECT}`);
  assert.equal(timelineVideoPublicUrl(OBJECT, "http://127.0.0.1:54321"), `http://127.0.0.1:54321/storage/v1/object/public/portal-videos/${OBJECT}`);
  for (const path of [
    null, "", "timeline/cn-insurance-buy/x.mp4", "timeline/Cn/39000000-0000-4000-8000-0000000000bb.mp4", `../${OBJECT}`, `${OBJECT}?x=1`,
    "timeline/cn-insurance-buy/39000000-0000-4000-8000-0000000000BB.mp4", "other/cn-insurance-buy/39000000-0000-4000-8000-0000000000bb.mp4",
    `${OBJECT}\n`,
  ]) {
    assert.equal(timelineVideoPublicUrl(path, SUPABASE), null, String(path));
  }
  for (const base of ["", "ftp://x.test", "https://x.test/path", "javascript:alert(1)"]) assert.equal(timelineVideoPublicUrl(OBJECT, base), null, base);
});

test("YouTube: only an 11-char id, always the nocookie embed", () => {
  assert.equal(youtubeNocookieEmbedUrl("dQw4w9WgXcQ"), "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
  for (const id of [null, "", "dQw4w9WgXc", "dQw4w9WgXcQQ", "dQw4w9WgX/Q", "https://youtu.be/dQw4w9WgXcQ"]) {
    assert.equal(youtubeNocookieEmbedUrl(id), null, String(id));
  }
});

test("language: ?lang=ky is Kyrgyz, everything else Russian", () => {
  assert.equal(timelineVideoLang("ky"), "ky");
  for (const raw of [undefined, "ru", "en", "KY", ["ky"], ""]) assert.equal(timelineVideoLang(raw), "ru", String(raw));
});

test("published video by key: strict rows, missing key is a calm state, a broken answer is not", () => {
  const file = findPublishedTimelineVideo([ROW(), ROW({ video_key: "other" })], "cn-insurance-buy");
  assert.deepEqual(file, { videoKey: "cn-insurance-buy", titleRu: "Как оплатить страховку", titleKy: "Камсыздандырууну кантип төлөө", source: { kind: "file", objectPath: OBJECT } });
  assert.deepEqual(timelineVideoPlayback(file, SUPABASE), { kind: "video", src: `${SUPABASE}/storage/v1/object/public/portal-videos/${OBJECT}` });

  const yt = findPublishedTimelineVideo([ROW({ source_kind: "youtube", object_path: null, youtube_id: "dQw4w9WgXcQ" })], "cn-insurance-buy");
  assert.deepEqual(timelineVideoPlayback(yt, SUPABASE), { kind: "youtube", src: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" });

  const url = "https://cdn.example.test/videos/insurance.mp4";
  const mp4 = findPublishedTimelineVideo([ROW({ source_kind: "mp4_url", object_path: null, external_url: url })], "cn-insurance-buy");
  assert.deepEqual(timelineVideoPlayback(mp4, SUPABASE), { kind: "video", src: url });

  assert.equal(findPublishedTimelineVideo([], "cn-insurance-buy"), "missing");
  assert.equal(findPublishedTimelineVideo([ROW({ video_key: "other" })], "cn-insurance-buy"), "missing");
  for (const data of [null, {}, "[]", [ROW(), ROW()]]) assert.equal(findPublishedTimelineVideo(data, "cn-insurance-buy"), null, JSON.stringify(data));
  for (const over of [
    { title_ru: "" }, { title_ky: " " }, { source_kind: "draft" }, { object_path: "timeline/x.mp4" }, { external_url: "https://x.test/a.mp4" },
    { source_kind: "youtube", object_path: null, youtube_id: "bad" }, { source_kind: "mp4_url", object_path: null, external_url: "http://x.test/a.mp4" },
    { source_kind: "mp4_url", object_path: null, external_url: "https://youtu.be/dQw4w9WgXcQ" }, { source_kind: "mp4_url", object_path: null, external_url: "https://u:p@x.test/a.mp4" },
  ]) {
    assert.equal(findPublishedTimelineVideo([ROW(over)], "cn-insurance-buy"), null, JSON.stringify(over));
  }
});

test("page: public route outside the groups, strict key, noindex, native player without autoplay; strings ru+ky", () => {
  const page = read("src/app/videos/[key]/page.tsx");
  assert.match(page, /export const dynamic = "force-dynamic";/u);
  assert.match(page, /if \(!isTimelineVideoKey\(key\)\) notFound\(\);/u);
  assert.match(page, /robots: \{ index: false, follow: false \}/u);
  assert.match(page, /getPortalStrings\("video", lang\)/u);
  const view = read("src/components/videos/TimelineVideoView.tsx");
  assert.equal((view.match(/<h1\b/gu) ?? []).length, 1, "one h1");
  assert.match(view, /<EvoLogo /u);
  assert.match(view, /<video[\s\S]*?controls[\s\S]*?playsInline[\s\S]*?preload="metadata"/u);
  assert.doesNotMatch(view, /\sautoPlay\b|allow="[^"]*autoplay|[?&]autoplay=|animate-|transition/u, "no autoplay and no own motion");
  assert.match(view, /<iframe[\s\S]*?title=\{title\}/u, "the YouTube frame has a name");
  for (const file of ["src/app/videos/[key]/page.tsx", "src/components/videos/TimelineVideoView.tsx"]) {
    const text = read(file);
    assert.ok(text.split("\n").length <= 150, `${file} is over 150 lines`);
    assert.doesNotMatch(text, /#[0-9a-f]{3,8}\b/iu, `${file}: tokens, not hex`);
  }
  const source = read("src/lib/server/timeline-video-public-source.ts");
  assert.match(source, /^import "server-only";/u);
  assert.match(source, /rpc\("portal_timeline_videos_v1", \{ p_organization_id: organizationId \}\)/u);
  const { ru, ky } = PORTAL_DICTIONARIES.video;
  assert.deepEqual(Object.keys(ky).sort(), Object.keys(ru).sort());
  assert.equal(ru.missingTitle, "Видео пока не загружено");
});
