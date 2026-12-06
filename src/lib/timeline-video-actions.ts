"use server";
import { revalidatePath } from "next/cache";

import { isStaffPreview } from "./platform-access";
import { requirePlatformStaffActor } from "./platform-guards";
import { parseSalesUuid } from "./platform-sales-register-contract";
import { exactActionStringFields } from "./server/action-form-fields";
import { isTimelineVideoKey, parseTimelineVideoCredit, parseTimelineVideoLink } from "./timeline-video-links";
import { knownTimelineVideoKeys } from "./timeline-videos-contract";
import { recordTimelineVideoWithoutFile, retireTimelineVideo, type TimelineVideoCommandStatus } from "./v3/timeline-videos-source";

/**
 * «Настройки → Видео» (миграция 390) без файла: названия ru/ky, автор ролика (404, пусто - нет) и ссылка (прямой https .mp4 или YouTube) либо только названия,
 * и «Снять». Файл сюда не идёт (предел тела server action 1 МБ) - он идёт через `POST /api/v3/settings/timeline-videos`.
 * Просмотр роли отказывает до любого чтения; право (системный администратор) и повтор по id запроса решает база.
 */
export type TimelineVideoActionState = Readonly<{ status: TimelineVideoCommandStatus | "bad_link" | "unknown_key" }>;

const title = (value: string): string | null => {
  const text = value.trim();
  return text.length >= 1 && text.length <= 200 && !/\p{Cc}/u.test(text) ? text : null;
};

export async function saveTimelineVideoAction(form: FormData): Promise<TimelineVideoActionState> {
  const actor = await requirePlatformStaffActor();
  if (isStaffPreview(actor)) return { status: "forbidden" };
  const fields = exactActionStringFields(form, ["request_id", "video_key", "title_ru", "title_ky", "credit", "link"]);
  const requestId = fields && parseSalesUuid(fields.get("request_id"));
  const videoKey = fields?.get("video_key");
  const titleRu = fields && title(fields.get("title_ru")!);
  const titleKy = fields && title(fields.get("title_ky")!);
  const credit = fields ? parseTimelineVideoCredit(fields.get("credit")) : undefined;
  if (!fields || !requestId || !titleRu || !titleKy || credit === undefined) return { status: "invalid" };
  if (!isTimelineVideoKey(videoKey) || !knownTimelineVideoKeys().has(videoKey)) return { status: "unknown_key" };
  const rawLink = fields.get("link")!.trim();
  const link = rawLink === "" ? null : parseTimelineVideoLink(rawLink);
  if (rawLink !== "" && !link) return { status: "bad_link" };
  const status = await recordTimelineVideoWithoutFile(actor, { videoKey, titleRu, titleKy, credit, link, requestId });
  if (status === "saved") revalidatePath("/settings");
  return { status };
}

export async function retireTimelineVideoAction(form: FormData): Promise<TimelineVideoActionState> {
  const actor = await requirePlatformStaffActor();
  if (isStaffPreview(actor)) return { status: "forbidden" };
  const fields = exactActionStringFields(form, ["request_id", "video_key"]);
  const requestId = fields && parseSalesUuid(fields.get("request_id"));
  const videoKey = fields?.get("video_key");
  if (!fields || !requestId || !isTimelineVideoKey(videoKey)) return { status: "invalid" };
  const status = await retireTimelineVideo(actor, videoKey, requestId);
  if (status === "retired" || status === "unchanged") revalidatePath("/settings");
  return { status };
}
