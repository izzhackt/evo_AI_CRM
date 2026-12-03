import "server-only";

import { cache } from "react";

import { createSupabaseServerClient } from "../supabase/server";
import { publishedTimelineVideoKeys } from "../timeline-video-player.ts";

/**
 * Опубликованные ролики пути (миграция 390) от имени студента: `portal_timeline_videos_v1` без аргумента берёт его
 * организацию из сессии. Сбой или миграция ещё не применена - пустой список: видео-ссылки просто не показываются,
 * путь остаётся (мёртвой кнопки нет). `cache`: одно чтение на запрос.
 */
export const readPublishedTimelineVideoKeys = cache(async (): Promise<readonly string[]> => {
  try {
    const client = await createSupabaseServerClient();
    const { data, error } = await client.schema("platform").rpc("portal_timeline_videos_v1");
    return error ? [] : publishedTimelineVideoKeys(data);
  } catch {
    return [];
  }
});
