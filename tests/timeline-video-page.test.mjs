// Публичная страница обучающего ролика `/videos/<ключ>` (миграция 390, Р1 03.12.2026, этап 3): строгий разбор ответа
// `portal_timeline_videos_v1`, адрес файла только из нашего бакета и шаблона, YouTube только youtube-nocookie, язык из
// `?lang`, разметка страницы. Исключение прокси и шаблон маршрута проверяет tests/app-links.test.mjs.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

import { PORTAL_DICTIONARIES } from "../src/lib/portal/i18n.ts";
import {
  findPublishedTimelineVideo,
  timelineVideoLang,
  timelineVideoPlayback,
  timelineVideoPublicUrl,
  youtubeNocookieEmbedUrl,
} from "../src/lib/timeline-video-player.ts";
import { timelineVideoContext } from "../src/lib/timeline-video-context.ts";

const TODAY = "2026-12-03";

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
  assert.deepEqual(file, { videoKey: "cn-insurance-buy", titleRu: "Как оплатить страховку", titleKy: "Камсыздандырууну кантип төлөө", credit: null, source: { kind: "file", objectPath: OBJECT } });
  // Автор (404) - подпись: есть - строка, кривой - нет строки, сам ролик открывается.
  assert.equal(findPublishedTimelineVideo([ROW({ credit: "Кирилл Скидан, @s_kid_an" })], "cn-insurance-buy").credit, "Кирилл Скидан, @s_kid_an");
  for (const credit of [42, "", " x", "x".repeat(121)]) assert.equal(findPublishedTimelineVideo([ROW({ credit })], "cn-insurance-buy").credit, null, JSON.stringify(credit));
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
  const player = read("src/components/videos/TimelineVideoPlayer.tsx");
  assert.equal((view.match(/<h1\b/gu) ?? []).length, 1, "one h1");
  assert.match(view, /<EvoLogo /u);
  assert.match(view, /<main lang=\{lang\} data-theme="light"/u, "always light: the logo has black letters");
  assert.match(view, /href="\/portal"/u, "back to the student's path");
  assert.match(view, /\{strings\.backToPath \? \(/u, "the back link only for visitors from the web cabinet");
  assert.match(page, /const fromPortal = query\.from === "portal";/u);
  assert.match(page, /backToPath: fromPortal \? strings\.backToPath : null/u);
  assert.match(page, /timelineVideoContext\(key, lang, todayForTimeline\(\)\)/u);
  assert.match(view, /target="_blank"\s+rel="noopener noreferrer"/u, "item links open outside");
  assert.match(player, /^"use client";/u);
  assert.match(player, /<video[\s\S]*?controls[\s\S]*?playsInline[\s\S]*?preload="metadata"/u);
  assert.match(player, /`\$\{src\}#t=0\.1`/u, "first frame instead of an empty box");
  assert.match(player, /aria-label=\{playLabel\}/u, "the red play button has a name");
  assert.match(player, /\{!ready \|\| started \|\| failed \? null : \(/u, "no dead button before hydration, none over a running or broken video");
  assert.match(player, /onError=\{\(\) => setFailed\(true\)\}/u);
  assert.match(player, /el\?\.focus\(\);/u, "focus moves to the player");
  for (const text of [view, player]) {
    assert.doesNotMatch(text, /\sautoPlay\b|allow="[^"]*autoplay|[?&]autoplay=|animate-|transition/u, "no autoplay and no own motion");
  }
  assert.match(view, /<iframe[\s\S]*?title=\{title\}/u, "the YouTube frame has a name");
  for (const file of ["src/app/videos/[key]/page.tsx", "src/components/videos/TimelineVideoView.tsx", "src/components/videos/TimelineVideoPlayer.tsx"]) {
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
  assert.equal(ru.backToPath, "К моему пути");
});

test("step card: the video's place in the path, ru and ky, only external https links of the same item", () => {
  const ru = timelineVideoContext("cn-insurance-buy", "ru", TODAY);
  assert.equal(ru.country, "Китай");
  assert.equal(ru.step, 7);
  assert.equal(ru.total, 8);
  assert.equal(ru.stepTitle, "Виза X1 и сборы в дорогу");
  assert.match(ru.item, /^Купите билет, оплатите медицинскую страховку/u);
  assert.deepEqual(ru.links, [{ id: "insurance", label: "Оплата медицинской страховки: lxbx.net", href: "https://www.lxbx.net/home" }]);
  const ky = timelineVideoContext("cn-insurance-buy", "ky", TODAY);
  assert.equal(ky.country, "Кытай");
  assert.equal(ky.links[0].label, "Медициналык камсыздандыруу үчүн төлөм: lxbx.net");
  assert.deepEqual(timelineVideoContext("cn-insurance-treatment", "ru", TODAY).links, [], "no other link at that item");
  for (const key of ["no-such-video", "", null, "Cn-Insurance-Buy", "../x"]) assert.equal(timelineVideoContext(key, "ru", TODAY), null, String(key));

  const words = (t) => ({ ru: t, ky: t });
  const file = (status, links, item = {}) => ({ status, validUntil: "2027-10-31", name: words("Страна"), steps: [
    { order: 1, title: words("Первый"), checklist: [{ status: "confirmed", text: words("Пункт"), links, ...item }] },
    { order: 2, title: words("Второй"), checklist: [] },
  ] });
  const links = [
    { id: "film", label: words("Видео"), video: "demo-video" },
    { id: "site", label: words("Сайт"), url: "https://example.test/a" },
    { id: "module", label: words("Модуль"), url: "https://example.test/m", appModule: "documents" },
  ];
  assert.equal(timelineVideoContext("demo-video", "ru", TODAY, { x: file("draft", links) }), null, "only approved paths");
  assert.equal(timelineVideoContext("demo-video", "ru", TODAY, { x: file("approved", links, { status: "verify" }) }), null, "a verify item is hidden, as in the cabinet");
  const dated = file("approved", links, { text: { ...words("Пункт 2027"), undated: words("Пункт без года") } });
  assert.equal(timelineVideoContext("demo-video", "ru", TODAY, { x: dated }).item, "Пункт 2027");
  assert.equal(timelineVideoContext("demo-video", "ru", "2027-11-01", { x: dated }).item, "Пункт без года", "after validUntil: undated text");
  const gone = file("approved", links, { text: { ...words("Пункт 2027"), undated: null } });
  assert.equal(timelineVideoContext("demo-video", "ru", "2027-11-01", { x: gone }), null, "undated: null hides the item");
  const own = timelineVideoContext("demo-video", "ru", TODAY, { x: file("draft", links), y: file("approved", links) });
  assert.equal(own.total, 2);
  assert.deepEqual(own.links.map((l) => l.href), ["https://example.test/a", "https://example.test/m"], "videos are not item links here");
});

/* ------------------------------------------------------------------ настоящая страница, подменено только чтение базы */

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
let pageModule;
async function renderPage() {
  if (pageModule) return pageModule;
  const dir = mkdtempSync(join(tmpdir(), "video-page-"));
  try {
    writeFileSync(join(dir, "entry.tsx"), `
import { renderToStaticMarkup } from "react-dom/server";
import Page from "@/app/videos/[key]/page";
export async function html(key, query) {
  return renderToStaticMarkup(await Page({ params: Promise.resolve({ key }), searchParams: Promise.resolve(query) }));
}`);
    const outfile = join(dir, "out.cjs");
    const stub = (filter, contents) => ({ filter, contents });
    const stubs = [
      stub(/timeline-video-public-source(\.ts)?$/, "export async function readPublishedTimelineVideo(key) { return globalThis.__videoRead(key); }"),
      stub(/^next\/navigation$/, "export function notFound() { throw new Error('notfound'); }"),
      stub(/brand\/EvoLogo$/, "export function EvoLogo() { return null; }"),
    ];
    await build({
      entryPoints: [join(dir, "entry.tsx")], outfile, bundle: true, platform: "node", format: "cjs", jsx: "automatic",
      tsconfig: root("tsconfig.json"), absWorkingDir: root(""), nodePaths: [root("node_modules")], logLevel: "silent",
      define: { "process.env.NODE_ENV": '"production"' },
      plugins: [{ name: "video-page-test", setup(b) {
        stubs.forEach(({ filter }, i) => {
          b.onResolve({ filter }, () => ({ path: `stub-${i}`, namespace: "stub" }));
        });
        b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: stubs[Number(args.path.slice(5))].contents, loader: "js" }));
      } }],
    });
    pageModule = createRequire(root("package.json"))(outfile);
    return pageModule;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const playing = (credit) => ({ status: "ok", playback: { kind: "youtube", src: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" },
  video: { videoKey: "cn-alipay", titleRu: "Как настроить Alipay", titleKy: "Alipayди кантип жөндөө керек", credit, source: { kind: "youtube", youtubeId: "dQw4w9WgXcQ" } } });

test("player page: the author line shows under the video when it is set, in the visitor's language, and not otherwise", async () => {
  const { html } = await renderPage();
  globalThis.__videoRead = () => playing("Кирилл Скидан, @s_kid_an");
  const ru = await html("cn-alipay", {});
  assert.match(ru, /<h1[^>]*>Как настроить Alipay<\/h1>/u);
  assert.match(ru, />Видео: Кирилл Скидан, @s_kid_an</u);
  assert.match(ru, /Установите до вылета WeChat, Alipay/u, "the Alipay video sits at the install-before-departure item");
  const ky = await html("cn-alipay", { lang: "ky" });
  assert.match(ky, />Видео: Кирилл Скидан, @s_kid_an</u);
  globalThis.__videoRead = () => playing(null);
  assert.doesNotMatch(await html("cn-alipay", {}), /Кирилл|Видео: /u, "no author, no line");
  globalThis.__videoRead = () => ({ status: "missing" });
  const missing = await html("cn-esim", {});
  assert.match(missing, /Видео пока не загружено/u);
  assert.match(missing, /SIM-карту/u, "the eSIM video sits at the local SIM item on arrival");
  assert.doesNotMatch(missing, /Видео: /u);
});
