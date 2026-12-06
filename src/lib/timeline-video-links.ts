/**
 * Видео в шагах пути (миграция 390): что админ вставил вместо файла и куда кладётся файл.
 *
 * Ссылка - прямой https .mp4 или YouTube (решение владельца 03.12.2026). Из YouTube хранится только нормализованный id
 * (11 знаков), не вставленный адрес: плеер собирает свой адрес youtube-nocookie сам. Шаблоны те же, что в
 * `platform.record_timeline_video_v1` (база проверит ещё раз и ответит 22023).
 */
import { TIMELINE_VIDEO_CREDIT_MAX, TIMELINE_VIDEO_KEY_PATTERN } from "./timeline-video-limits.ts";

export type TimelineVideoLink =
  | Readonly<{ kind: "youtube"; youtubeId: string }>
  | Readonly<{ kind: "mp4_url"; url: string }>;

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/u;
const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com"]);
/** Тот же шаблон, что SQL (`~*`): хост из меток, порт по желанию, путь на .mp4, запрос по желанию, без фрагмента. */
const MP4_URL =
  /^https:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+(?::[0-9]{1,5})?\/[^\s\p{Cc}#?]*\.mp4(?:\?[^\s\p{Cc}#]*)?$/iu;
const MAX_URL = 2048;

/** Объект в бакете: новое имя на каждую замену (публичная отдача кэшируется 7 дней). */
export const TIMELINE_VIDEO_OBJECT_PATTERN =
  /^timeline\/[a-z][a-z0-9-]{0,31}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4$/u;

export function isTimelineVideoKey(value: unknown): value is string {
  return typeof value === "string" && TIMELINE_VIDEO_KEY_PATTERN.test(value);
}

export function timelineVideoObjectName(videoKey: string, uuid: string): string | null {
  const name = `timeline/${videoKey}/${uuid.toLowerCase()}.mp4`;
  return isTimelineVideoKey(videoKey) && TIMELINE_VIDEO_OBJECT_PATTERN.test(name) ? name : null;
}

function youtubeId(url: URL): string | null {
  const host = url.hostname.toLowerCase();
  let id: string | null = null;
  if (host === "youtu.be") id = url.pathname.split("/")[1] ?? null;
  else if (YOUTUBE_HOSTS.has(host)) {
    if (url.pathname === "/watch") id = url.searchParams.get("v");
    else if (/^\/shorts\/[^/]+\/?$/u.test(url.pathname)) id = url.pathname.split("/")[2] ?? null;
  }
  return id !== null && YOUTUBE_ID.test(id) ? id : null;
}

/** Разбор вставленной ссылки; всё остальное (страницы-плееры, http, учётные данные в адресе) - `null`. */
export function parseTimelineVideoLink(raw: unknown): TimelineVideoLink | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (text === "" || text.length > MAX_URL || /[\s\p{Cc}]/u.test(text)) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.protocol === "https:") {
    const id = youtubeId(url);
    if (id) return { kind: "youtube", youtubeId: id };
  }
  if (url.protocol !== "https:" || url.hash || !MP4_URL.test(text)) return null;
  return { kind: "mp4_url", url: text };
}

/**
 * Автор ролика (миграция 404) для записи: пусто - `null` (автора нет), строка 1-120 знаков без управляющих - она без
 * пробелов по краям, всё остальное - `undefined` (запись отклоняется). База проверит ещё раз и ответит 22023.
 */
export function parseTimelineVideoCredit(raw: unknown): string | null | undefined {
  if (typeof raw !== "string") return undefined;
  const text = raw.trim();
  if (text === "") return null;
  // Знаки считаются как в SQL `char_length` (кодовые точки), а не единицы UTF-16.
  return [...text].length <= TIMELINE_VIDEO_CREDIT_MAX && !/\p{Cc}/u.test(text) ? text : undefined;
}

/** Автор ролика при чтении: подпись, а не данные ролика - кривой или отсутствующий даёт `null` и ролик не ломает. */
export function readTimelineVideoCredit(raw: unknown): string | null {
  const credit = parseTimelineVideoCredit(raw);
  return typeof credit === "string" && credit === raw ? credit : null;
}
