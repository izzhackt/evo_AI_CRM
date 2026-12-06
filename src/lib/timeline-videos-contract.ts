/**
 * «Настройки → Видео» (миграция 390): строгий разбор ответа `platform.staff_timeline_videos_v1` и строки таблицы.
 *
 * Единственный источник ключей - JSON пути: ключ - поле `video` у ссылки пункта. Строка таблицы есть у каждого ключа из
 * разобранных путей (где он стоит: страна, шаг, пункт) и у ключа, который есть только в базе (ролик остался, а из пути его
 * убрали - его можно снять). Кривой ответ базы - `null`, страница говорит «не удалось прочитать».
 */
import { COUNTRY_TIMELINES } from "./portal/country-timeline.ts";
import { TIMELINE_VIDEO_OBJECT_PATTERN, isTimelineVideoKey, readTimelineVideoCredit } from "./timeline-video-links.ts";
import { TIMELINE_VIDEO_MAX_BYTES, TIMELINE_VIDEO_SOURCE_KINDS, type TimelineVideoSourceKind } from "./timeline-video-limits.ts";

type Words = Readonly<{ ru: string; ky: string }>;
/** Ровно то, что нужно из разобранного пути (`CountryTimelineFile`): структурно, чтобы тест мог дать свой путь. */
type TimelineShape = Readonly<{
  name: Words;
  steps: readonly Readonly<{
    order: number;
    title: Words;
    checklist: readonly Readonly<{ text: Words; links?: readonly Readonly<{ label: Words }>[] }>[];
  }>[];
}>;

export type TimelineVideoPlace = Readonly<{ country: string; step: number; stepTitle: string; item: string }>;
export type TimelineVideoSlot = Readonly<{ videoKey: string; label: Words; places: readonly TimelineVideoPlace[] }>;

export type TimelineVideo = Readonly<{
  videoKey: string;
  titleRu: string;
  titleKy: string;
  /** Автор ролика (404); `null` - нет или база ещё без 404. */
  credit: string | null;
  state: "published" | "retired";
  sourceKind: TimelineVideoSourceKind | null;
  /** есть в модели, намеренно не рисуется: путь объекта в бакете. */
  objectPath: string | null;
  externalUrl: string | null;
  youtubeId: string | null;
  byteSize: number | null;
  updatedAt: string;
  updatedByDisplayName: string | null;
}>;

export type TimelineVideosRead =
  | Readonly<{ status: "ok"; rows: readonly TimelineVideoRow[] }>
  | Readonly<{ status: "forbidden" | "not_ready" | "unavailable" }>;

export type TimelineVideoRow = Readonly<{
  videoKey: string;
  /** Название ссылки в пути (или из базы, если ключа в пути больше нет). */
  label: Words;
  places: readonly TimelineVideoPlace[];
  inTimeline: boolean;
  video: TimelineVideo | null;
}>;

/** Все `video`-ключи разобранных путей; порядок - как в файлах. */
export function timelineVideoSlots(timelines: Readonly<Record<string, TimelineShape>>): readonly TimelineVideoSlot[] {
  const slots = new Map<string, { label: Words; places: TimelineVideoPlace[] }>();
  for (const timeline of Object.values(timelines)) {
    for (const step of timeline.steps) {
      for (const item of step.checklist) {
        for (const link of item.links ?? []) {
          const key = "video" in link ? (link as { video?: unknown }).video : undefined;
          if (!isTimelineVideoKey(key)) continue;
          const slot = slots.get(key) ?? { label: link.label, places: [] };
          slot.places.push({ country: timeline.name.ru, step: step.order, stepTitle: step.title.ru, item: item.text.ru });
          slots.set(key, slot);
        }
      }
    }
  }
  return [...slots].map(([videoKey, slot]) => ({ videoKey, label: slot.label, places: slot.places }));
}

/** Ключи из разобранных путей: загрузка, ссылка и названия принимаются только для них. */
export function knownTimelineVideoKeys(timelines: Readonly<Record<string, TimelineShape>> = COUNTRY_TIMELINES): ReadonlySet<string> {
  return new Set(timelineVideoSlots(timelines).map((slot) => slot.videoKey));
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u;
const str = (value: unknown, max: number): value is string => typeof value === "string" && value.length >= 1 && value.length <= max;
function nul<T>(value: unknown, ok: (v: unknown) => v is T): value is T | null {
  return value === null || ok(value);
}

function parseVideo(raw: unknown): TimelineVideo | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const v = raw as Record<string, unknown>;
  const kind = v.source_kind;
  const isKind = (x: unknown): x is TimelineVideoSourceKind => TIMELINE_VIDEO_SOURCE_KINDS.includes(x as TimelineVideoSourceKind);
  const isPath = (x: unknown): x is string => typeof x === "string" && TIMELINE_VIDEO_OBJECT_PATTERN.test(x);
  const isUrl = (x: unknown): x is string => str(x, 2048) && x.startsWith("https://");
  const isYoutube = (x: unknown): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{11}$/u.test(x);
  const isSize = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 1 && (x as number) <= TIMELINE_VIDEO_MAX_BYTES;
  if (!isTimelineVideoKey(v.video_key) || !str(v.title_ru, 200) || !str(v.title_ky, 200)
    || (v.state !== "published" && v.state !== "retired") || !nul(kind, isKind) || !nul(v.object_path, isPath)
    || !nul(v.external_url, isUrl) || !nul(v.youtube_id, isYoutube) || !nul(v.byte_size, isSize)
    || typeof v.updated_at !== "string" || !ISO.test(v.updated_at) || !nul(v.updated_by_display_name, (x): x is string => str(x, 200))) return null;
  const consistent = v.state === "retired"
    ? kind === null && v.object_path === null && v.external_url === null && v.youtube_id === null
    : (kind === "file") === (v.object_path !== null && v.byte_size !== null)
      && (kind === "mp4_url") === (v.external_url !== null) && (kind === "youtube") === (v.youtube_id !== null);
  if (!consistent) return null;
  return {
    videoKey: v.video_key, titleRu: v.title_ru, titleKy: v.title_ky, credit: readTimelineVideoCredit(v.credit), state: v.state, sourceKind: kind, objectPath: v.object_path,
    externalUrl: v.external_url, youtubeId: v.youtube_id, byteSize: v.byte_size, updatedAt: v.updated_at,
    updatedByDisplayName: v.updated_by_display_name,
  };
}

/** Ответ базы - только своей организации и без повторов ключа; иначе `null`. */
export function parseStaffTimelineVideos(data: unknown, organizationId: string): readonly TimelineVideo[] | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const root = data as Record<string, unknown>;
  if (root.organization_id !== organizationId || !Array.isArray(root.videos)) return null;
  const videos = root.videos.map(parseVideo);
  if (videos.some((video) => video === null)) return null;
  const parsed = videos as TimelineVideo[];
  return new Set(parsed.map((video) => video.videoKey)).size === parsed.length ? parsed : null;
}

/** Строки: сначала ключи пути в их порядке, потом ключи, которые остались только в базе. */
export function timelineVideoRows(slots: readonly TimelineVideoSlot[], videos: readonly TimelineVideo[]): readonly TimelineVideoRow[] {
  const byKey = new Map(videos.map((video) => [video.videoKey, video]));
  const rows: TimelineVideoRow[] = slots.map((slot) => ({
    videoKey: slot.videoKey, label: slot.label, places: slot.places, inTimeline: true, video: byKey.get(slot.videoKey) ?? null,
  }));
  const known = new Set(slots.map((slot) => slot.videoKey));
  for (const video of videos) {
    if (!known.has(video.videoKey)) rows.push({ videoKey: video.videoKey, label: { ru: video.titleRu, ky: video.titleKy }, places: [], inTimeline: false, video });
  }
  return rows;
}
