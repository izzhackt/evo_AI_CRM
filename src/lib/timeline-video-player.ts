/**
 * Страница плеера `/videos/<key>` (миграция 390, решение владельца Р1: обучающие ролики без личных данных, публичны).
 *
 * Строгий разбор ответа `platform.portal_timeline_videos_v1` и адрес воспроизведения. Адрес файла - только наш бакет
 * `portal-videos` и наш шаблон имени объекта (как `university-photo-url.ts`); прямая ссылка проходит тот же разбор, что
 * при сохранении; YouTube - только youtube-nocookie по 11-значному id. Всё иное - `null`, а не выдуманная ссылка.
 */
import { TIMELINE_VIDEO_OBJECT_PATTERN, isTimelineVideoKey, parseTimelineVideoLink, readTimelineVideoCredit } from "./timeline-video-links.ts";
import { TIMELINE_VIDEO_BUCKET } from "./timeline-video-limits.ts";

export type TimelineVideoLang = "ru" | "ky";

export type PublicTimelineVideoSource =
  | Readonly<{ kind: "file"; objectPath: string }>
  | Readonly<{ kind: "mp4_url"; url: string }>
  | Readonly<{ kind: "youtube"; youtubeId: string }>;

export type PublicTimelineVideo = Readonly<{
  videoKey: string;
  titleRu: string;
  titleKy: string;
  /** Автор ролика (404), страница плеера пишет «Видео: <автор>»; `null` - строки нет. */
  credit: string | null;
  source: PublicTimelineVideoSource;
}>;

/** `video` - браузерный `<video>` (файл или прямой mp4), `youtube` - окно youtube-nocookie. */
export type TimelineVideoPlayback = Readonly<{ kind: "video" | "youtube"; src: string }>;

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/u;

/** `?lang=ky` - кыргызский; всё остальное (нет, повтор, мусор) - русский. */
export function timelineVideoLang(raw: unknown): TimelineVideoLang {
  return raw === "ky" ? "ky" : "ru";
}

/** Публичный адрес объекта бакета; путь не по шаблону или адрес проекта не http(s) - `null`. */
export function timelineVideoPublicUrl(objectPath: unknown, supabaseUrl: string): string | null {
  if (typeof objectPath !== "string" || !TIMELINE_VIDEO_OBJECT_PATTERN.test(objectPath)) return null;
  if (!/^https?:\/\/[^\s/?#]+\/*$/u.test(supabaseUrl)) return null;
  return `${supabaseUrl.replace(/\/+$/u, "")}/storage/v1/object/public/${TIMELINE_VIDEO_BUCKET}/${objectPath}`;
}

/** Окно YouTube без cookie до нажатия; только 11-значный id. */
export function youtubeNocookieEmbedUrl(youtubeId: unknown): string | null {
  return typeof youtubeId === "string" && YOUTUBE_ID.test(youtubeId)
    ? `https://www.youtube-nocookie.com/embed/${youtubeId}`
    : null;
}

const title = (value: unknown): value is string => typeof value === "string" && value.trim() !== "" && value.length <= 200;

function parseRow(raw: unknown): PublicTimelineVideo | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const v = raw as Record<string, unknown>;
  if (!isTimelineVideoKey(v.video_key) || !title(v.title_ru) || !title(v.title_ky)) return null;
  const base = { videoKey: v.video_key, titleRu: v.title_ru, titleKy: v.title_ky, credit: readTimelineVideoCredit(v.credit) };
  if (v.source_kind === "file" && typeof v.object_path === "string" && TIMELINE_VIDEO_OBJECT_PATTERN.test(v.object_path)
    && v.external_url === null && v.youtube_id === null) {
    return { ...base, source: { kind: "file", objectPath: v.object_path } };
  }
  if (v.source_kind === "mp4_url" && v.object_path === null && v.youtube_id === null) {
    const link = parseTimelineVideoLink(v.external_url);
    return link?.kind === "mp4_url" && link.url === v.external_url ? { ...base, source: { kind: "mp4_url", url: link.url } } : null;
  }
  if (v.source_kind === "youtube" && typeof v.youtube_id === "string" && YOUTUBE_ID.test(v.youtube_id)
    && v.object_path === null && v.external_url === null) {
    return { ...base, source: { kind: "youtube", youtubeId: v.youtube_id } };
  }
  return null;
}

/**
 * Опубликованный ролик по ключу. `"missing"` - ключа среди опубликованных нет (ещё не загружен или снят);
 * `null` - ответ базы кривой (не массив или строка этого ключа не по контракту).
 */
export function findPublishedTimelineVideo(data: unknown, videoKey: string): PublicTimelineVideo | "missing" | null {
  if (!Array.isArray(data)) return null;
  const rows = data.filter((row) => row && typeof row === "object" && (row as Record<string, unknown>).video_key === videoKey);
  if (rows.length === 0) return "missing";
  return rows.length === 1 ? parseRow(rows[0]) : null;
}

/**
 * Ключи опубликованных роликов для ссылок пути (`timelineVideoHrefs`). Строка не по контракту или повтор ключа ссылку не
 * даёт: страница плеера показала бы по ней «ещё не загружено». Ответ не массив - пусто (ссылок нет, путь не ломается).
 */
export function publishedTimelineVideoKeys(data: unknown): readonly string[] {
  if (!Array.isArray(data)) return [];
  const rows = data.map(parseRow).filter((video): video is PublicTimelineVideo => video !== null);
  const counts = new Map<string, number>();
  for (const row of data) {
    const key = row && typeof row === "object" ? (row as Record<string, unknown>).video_key : undefined;
    if (typeof key === "string") counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Object.freeze(rows.filter((video) => counts.get(video.videoKey) === 1).map((video) => video.videoKey));
}

/** Что ставить в плеер; источник, из которого честного адреса не собрать, - `null`. */
export function timelineVideoPlayback(video: PublicTimelineVideo, supabaseUrl: string): TimelineVideoPlayback | null {
  const { source } = video;
  if (source.kind === "youtube") {
    const src = youtubeNocookieEmbedUrl(source.youtubeId);
    return src ? { kind: "youtube", src } : null;
  }
  const src = source.kind === "file" ? timelineVideoPublicUrl(source.objectPath, supabaseUrl) : source.url;
  return src ? { kind: "video", src } : null;
}
