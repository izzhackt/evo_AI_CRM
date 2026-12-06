/**
 * Видео в шагах пути (миграция 390): один источник предела и типа ролика.
 *
 * Те же числа записаны вручную в SQL (бакет `portal-videos`, CHECK таблицы и
 * `platform.record_timeline_video_v1`) и в `supabase/config.toml`; равенство
 * проверяет `tests/upload-limits-single-source.test.mjs`.
 */

/** Бакет публичных обучающих роликов (решение владельца Р1: без личных данных). */
export const TIMELINE_VIDEO_BUCKET = "portal-videos";

/** 50 МиБ на файл (решение владельца Р2). */
export const TIMELINE_VIDEO_MAX_BYTES = 52_428_800;

/** Только MP4 (H.264 сжимает сотрудник до загрузки). */
export const TIMELINE_VIDEO_MIME_TYPES = ["video/mp4"] as const;

/** Ключ ролика из JSON пути: тот же шаблон, что в CHECK таблицы. */
export const TIMELINE_VIDEO_KEY_PATTERN = /^[a-z][a-z0-9-]{0,31}$/u;

/** Источник ролика: файл в бакете, прямая https-ссылка на .mp4 или YouTube. */
export const TIMELINE_VIDEO_SOURCE_KINDS = ["file", "mp4_url", "youtube"] as const;
export type TimelineVideoSourceKind = (typeof TIMELINE_VIDEO_SOURCE_KINDS)[number];

/** Автор ролика (миграция 404): до 120 знаков, тот же предел в CHECK столбца `credit` и в `record_timeline_video_v2`. */
export const TIMELINE_VIDEO_CREDIT_MAX = 120;
