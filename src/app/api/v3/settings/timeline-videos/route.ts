import { createTimelineVideoUploadHandler } from "../../../../../lib/server/timeline-video-route-handlers.ts";

// «Настройки -> Видео» (миграция 390): mp4 до 50 МБ к ключу пути. Только системный администратор, sameOrigin, не просмотр роли.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const POST = createTimelineVideoUploadHandler();
