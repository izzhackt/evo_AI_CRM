import "server-only";

import { COUNTRY_TIMELINES } from "../portal/country-timeline.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import { getPlatformSupabaseBackendConfig } from "../server/platform-supabase-backend-config.ts";
import { createPlatformSupabaseServiceClient } from "../server/platform-supabase-service-client.ts";
import { createSupabaseServerClient } from "../supabase/server.ts";
import { TIMELINE_VIDEO_OBJECT_PATTERN, type TimelineVideoLink } from "../timeline-video-links.ts";
import { TIMELINE_VIDEO_BUCKET } from "../timeline-video-limits.ts";
import {
  parseStaffTimelineVideos,
  timelineVideoRows,
  timelineVideoSlots,
  type TimelineVideosRead,
} from "../timeline-videos-contract.ts";

/**
 * «Настройки → Видео» (миграция 390): чтение и запись без файла от имени вошедшего сотрудника (клиент сессии, не service).
 * Права - только системный администратор - решает база (42501 остальным). Файл идёт через `POST /api/v3/settings/timeline-videos`.
 * Освобождённый объект (замена файла ссылкой, снятие) удаляет сервер: публичная отдача кэшируется, имя у файла каждый раз новое.
 */

export type TimelineVideoCommandStatus = "saved" | "retired" | "unchanged" | "forbidden" | "invalid" | "unavailable";
type RpcError = Readonly<{ code?: string; message?: string }>;

export async function readTimelineVideos(actor: ActivePlatformActor): Promise<TimelineVideosRead> {
  try {
    const { data, error } = await (await createSupabaseServerClient()).schema("platform").rpc("staff_timeline_videos_v1", {
      p_organization_id: actor.organizationId,
    });
    if (error) {
      const code = (error as RpcError).code;
      return { status: code === "42501" ? "forbidden" : code === "PGRST202" || code === "42883" ? "not_ready" : "unavailable" };
    }
    const videos = parseStaffTimelineVideos(data, actor.organizationId);
    return videos ? { status: "ok", rows: timelineVideoRows(timelineVideoSlots(COUNTRY_TIMELINES), videos) } : { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  }
}

function failure(error: RpcError): TimelineVideoCommandStatus {
  return error.code === "42501" ? "forbidden" : error.code === "22023" ? "invalid" : "unavailable";
}

/** Освобождённый объект - только наш шаблон имени в нашем бакете; ошибка удаления не отменяет записанное. */
export async function removeTimelineVideoObject(path: unknown): Promise<void> {
  if (typeof path !== "string" || !TIMELINE_VIDEO_OBJECT_PATTERN.test(path)) return;
  try {
    await createPlatformSupabaseServiceClient(getPlatformSupabaseBackendConfig()).storage.from(TIMELINE_VIDEO_BUCKET).remove([path]);
  } catch {
    // Остаток в бакете виден в Storage; повтор снятия его не вернёт, но и вреда студенту нет: ссылки на него больше нет.
  }
}

/** Названия, автор (`credit`, 404; `null` - нет) и ссылка (`link`) или без ссылки (`link: null` - прежний источник остаётся). */
export async function recordTimelineVideoWithoutFile(actor: ActivePlatformActor, input: Readonly<{
  videoKey: string; titleRu: string; titleKy: string; credit: string | null; link: TimelineVideoLink | null; requestId: string;
}>): Promise<TimelineVideoCommandStatus> {
  try {
    const { data, error } = await (await createSupabaseServerClient()).schema("platform").rpc("record_timeline_video_v2", {
      p_organization_id: actor.organizationId, p_video_key: input.videoKey, p_title_ru: input.titleRu, p_title_ky: input.titleKy,
      p_credit: input.credit,
      p_source_kind: input.link?.kind ?? "keep", p_object_path: null, p_byte_size: null,
      p_external_url: input.link?.kind === "mp4_url" ? input.link.url : null,
      p_youtube_id: input.link?.kind === "youtube" ? input.link.youtubeId : null, p_request_id: input.requestId,
    });
    if (error) return failure(error as RpcError);
    const result = data as Record<string, unknown> | null;
    if (!result || result.video_key !== input.videoKey) return "unavailable";
    // И на повторе: если первый ответ потерялся до удаления, прежний объект уходит сейчас (имена не повторяются).
    await removeTimelineVideoObject(result.replaced_object_path);
    return "saved";
  } catch {
    return "unavailable";
  }
}

export async function retireTimelineVideo(actor: ActivePlatformActor, videoKey: string, requestId: string): Promise<TimelineVideoCommandStatus> {
  try {
    const { data, error } = await (await createSupabaseServerClient()).schema("platform").rpc("retire_timeline_video_v1", {
      p_organization_id: actor.organizationId, p_video_key: videoKey, p_request_id: requestId,
    });
    if (error) return failure(error as RpcError);
    const result = data as Record<string, unknown> | null;
    if (!result || result.video_key !== videoKey) return "unavailable";
    await removeTimelineVideoObject(result.released_object_path);
    return result.changed === true ? "retired" : "unchanged";
  } catch {
    return "unavailable";
  }
}
