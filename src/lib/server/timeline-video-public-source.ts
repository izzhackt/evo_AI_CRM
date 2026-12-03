import "server-only";

import { cache } from "react";

import { readOrganizationId } from "./ai-agents/env.ts";
import { getPlatformSupabaseBackendConfig } from "./platform-supabase-backend-config.ts";
import { createPlatformSupabaseServiceClient } from "./platform-supabase-service-client.ts";
import { getSupabasePublicUrl } from "../supabase/config.ts";
import {
  findPublishedTimelineVideo,
  timelineVideoPlayback,
  type PublicTimelineVideo,
  type TimelineVideoPlayback,
} from "../timeline-video-player.ts";

/**
 * Чтение для публичной страницы `/videos/<key>` без входа (Р1). Миграция 390 не открывает `portal_timeline_videos_v1`
 * для anon: страница читает серверным ключом с организацией `EVO_PLATFORM_ORGANIZATION_ID`, и функция отдаёт только
 * опубликованные ролики этой организации (названия и источник, без личных данных). Любой сбой - спокойное состояние, не 500.
 */
export type PublishedTimelineVideoRead =
  | Readonly<{ status: "ok"; video: PublicTimelineVideo; playback: TimelineVideoPlayback }>
  | Readonly<{ status: "missing" | "unavailable" }>;

/** `cache`: метаданные и сама страница одного запроса читают базу один раз. */
export const readPublishedTimelineVideo = cache(async (videoKey: string): Promise<PublishedTimelineVideoRead> => {
  const organizationId = readOrganizationId(process.env);
  if (!organizationId) return { status: "unavailable" };
  try {
    const { data, error } = await createPlatformSupabaseServiceClient(getPlatformSupabaseBackendConfig())
      .schema("platform")
      .rpc("portal_timeline_videos_v1", { p_organization_id: organizationId });
    if (error) return { status: "unavailable" };
    const video = findPublishedTimelineVideo(data, videoKey);
    if (video === "missing") return { status: "missing" };
    const playback = video ? timelineVideoPlayback(video, getSupabasePublicUrl()) : null;
    return video && playback ? { status: "ok", video, playback } : { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  }
});
