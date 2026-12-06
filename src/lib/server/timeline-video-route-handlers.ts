import "server-only";

import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { TIMELINE_VIDEO_OBJECT_PATTERN, isTimelineVideoKey, parseTimelineVideoCredit, timelineVideoObjectName } from "../timeline-video-links.ts";
import { TIMELINE_VIDEO_BUCKET, TIMELINE_VIDEO_MAX_BYTES, TIMELINE_VIDEO_MIME_TYPES } from "../timeline-video-limits.ts";
import { knownTimelineVideoKeys } from "../timeline-videos-contract.ts";
import { errorResponse } from "./platform-case-agreement-storage-route-handlers.ts";
import { readBoundedMultipartForm } from "./platform-company-file-storage-route-handlers.ts";
import { STANDARD_UPLOAD_MAX_BYTES, uploadSupabaseStorageObjectWithTus } from "./platform-storage-resumable-upload.ts";

/**
 * `POST /api/v3/settings/timeline-videos` (миграция 390): системный администратор вне просмотра роли загружает mp4 к ключу пути.
 * Байты идут через наш сервер (шаблон «Реквизитов», #551), прямой загрузки из браузера в Storage нет. Порядок: сессия и Origin,
 * отказ в просмотре роли, предел тела, поля, MIME и сигнатура `ftyp`, право в базе (42501 - до хранения байтов), объект с новым
 * именем (TUS частями по 6 МиБ), запись `record_timeline_video_v2` (с автором ролика, миграция 404) с id запроса. Отказ базы (SQLSTATE) или повтор удаляет новый объект, обрыв - нет;
 * успешная замена удаляет прежний (публичная отдача кэшируется 7 дней, поэтому имя каждый раз новое).
 * ClamAV здесь намеренно не вызывается (решение владельца Р2): загружает только администратор, ролик обучающий, а clamd не
 * проверен на 50 МБ (StreamMaxLength).
 */
const NO_STORE = { "Cache-Control": "no-store" } as const;
const MULTIPART_MAX_BYTES = TIMELINE_VIDEO_MAX_BYTES + 1024 * 1024;
const FIELDS = new Set(["request_id", "video_key", "title_ru", "title_ky", "credit", "file"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export type TimelineVideoAdmin = Readonly<{ organizationId: string; userClient: SupabaseClient }>;

export type TimelineVideoUploadDependencies = Readonly<{
  /** Сессия, Origin и просмотр роли; `Response` - отказ. */
  authorize(request: Request): Promise<TimelineVideoAdmin | Response>;
  knownKeys(): ReadonlySet<string>;
  storeObject(objectName: string, bytes: Uint8Array): Promise<boolean>;
  removeObject(objectName: string): Promise<void>;
  newObjectId(): string;
}>;

function title(value: FormDataEntryValue | null): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length >= 1 && text.length <= 200 && !/\p{Cc}/u.test(text) ? text : null;
}

/** MP4 (ISO BMFF): байты 4-8 - «ftyp». */
export function looksLikeMp4(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
}

/**
 * Запись точно не прошла: PostgREST ответил с кодом SQLSTATE или своим PGRST*. Обрыв (status 0), шлюз 502/504 без кода или
 * исключение - неизвестно, закоммитила ли база: объект тогда остаётся (возможный остаток лучше ролика, который ведёт в пустоту),
 * повтор с тем же id запроса получит квитанцию первой записи и уберёт лишний объект.
 */
function recordSurelyFailed(saved: Readonly<{ status?: number; error: Readonly<{ code?: string }> }>): boolean {
  const code = saved.error.code;
  return saved.status !== 0 && typeof code === "string" && (/^[0-9A-Z]{5}$/u.test(code) || code.startsWith("PGRST"));
}

function rpcFailure(error: Readonly<{ code?: string }>): Response {
  if (error.code === "42501") return errorResponse(403, "timeline_video_forbidden");
  if (error.code === "22023") return errorResponse(400, "timeline_video_invalid");
  return errorResponse(503, "timeline_video_unavailable");
}

export function createTimelineVideoUploadHandler(overrides?: Partial<TimelineVideoUploadDependencies>) {
  const deps: TimelineVideoUploadDependencies = { ...defaultDependencies, ...overrides };
  return async function POST(request: Request): Promise<Response> {
    try {
      const admin = await deps.authorize(request);
      if (admin instanceof Response) return admin;
      // Право - в базе до чтения тела (до 50 МБ в памяти) и до хранения байтов: не-администратору 42501.
      const gate = await admin.userClient.schema("platform").rpc("staff_timeline_videos_v1", { p_organization_id: admin.organizationId });
      if (gate.error) return rpcFailure(gate.error);
      const contentLength = Number(request.headers.get("content-length"));
      if (Number.isFinite(contentLength) && contentLength > MULTIPART_MAX_BYTES) return errorResponse(413, "file_too_large");
      const contentType = request.headers.get("content-type") ?? "";
      if (!contentType.startsWith("multipart/form-data;")) return errorResponse(415, "multipart_required");
      const multipart = await readBoundedMultipartForm(request, contentType, MULTIPART_MAX_BYTES);
      if (multipart.status === "too_large") return errorResponse(413, "file_too_large");
      if (multipart.status !== "ok") return errorResponse(400, "invalid_multipart");
      const form = multipart.form;
      const keys = [...form.keys()];
      if (keys.length !== FIELDS.size || keys.some((key) => !FIELDS.has(key))) return errorResponse(400, "timeline_video_invalid");
      const requestId = form.get("request_id");
      const videoKey = form.get("video_key");
      const titleRu = title(form.get("title_ru"));
      const titleKy = title(form.get("title_ky"));
      const credit = parseTimelineVideoCredit(form.get("credit"));
      const file = form.get("file");
      if (typeof requestId !== "string" || !UUID.test(requestId) || !titleRu || !titleKy || credit === undefined || !(file instanceof File)) {
        return errorResponse(400, "timeline_video_invalid");
      }
      if (!isTimelineVideoKey(videoKey) || !deps.knownKeys().has(videoKey)) return errorResponse(400, "timeline_video_unknown_key");
      if (!(TIMELINE_VIDEO_MIME_TYPES as readonly string[]).includes(file.type.toLowerCase())) return errorResponse(415, "unsupported_mime_type");
      if (file.size < 1 || file.size > TIMELINE_VIDEO_MAX_BYTES) return errorResponse(413, "file_too_large");
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!looksLikeMp4(bytes)) return errorResponse(400, "file_signature_mismatch");


      const objectName = timelineVideoObjectName(videoKey, deps.newObjectId());
      if (!objectName) return errorResponse(503, "timeline_video_unavailable");
      if (!(await deps.storeObject(objectName, bytes))) {
        await deps.removeObject(objectName);
        return errorResponse(503, "storage_unavailable");
      }
      let saved: Awaited<ReturnType<SupabaseClient["rpc"]>>;
      try {
        saved = await admin.userClient.schema("platform").rpc("record_timeline_video_v2", {
          p_organization_id: admin.organizationId, p_video_key: videoKey, p_title_ru: titleRu, p_title_ky: titleKy, p_credit: credit,
          p_source_kind: "file",
          p_object_path: objectName, p_byte_size: bytes.byteLength, p_external_url: null, p_youtube_id: null, p_request_id: requestId.toLowerCase(),
        });
      } catch {
        return errorResponse(503, "timeline_video_unavailable");
      }
      if (saved.error) {
        if (recordSurelyFailed(saved)) await deps.removeObject(objectName);
        return rpcFailure(saved.error);
      }
      const result = saved.data as Record<string, unknown> | null;
      // Ответ не по контракту: запись могла пройти, объект не трогаем.
      if (!result || result.video_key !== videoKey) return errorResponse(503, "timeline_video_unavailable");
      // Повтор: первая попытка уже записала свой объект, этот лишний.
      if (result.replayed === true || result.object_path !== objectName) await deps.removeObject(objectName);
      const replaced = result.replaced_object_path;
      if (typeof replaced === "string" && TIMELINE_VIDEO_OBJECT_PATTERN.test(replaced) && replaced !== objectName) await deps.removeObject(replaced);
      return Response.json({ video_key: videoKey, replayed: result.replayed === true }, { status: 200, headers: NO_STORE });
    } catch {
      return errorResponse(503, "timeline_video_unavailable");
    }
  };
}

async function authorizeAdmin(request: Request): Promise<TimelineVideoAdmin | Response> {
  const { resolvePlatformActor } = await import("../platform-auth.ts");
  const actorResult = await resolvePlatformActor();
  if (actorResult.status !== "authenticated") return errorResponse(actorResult.status === "anonymous" ? 401 : 503, "unavailable");
  const { sameOrigin } = await import("./student-payment-receipts-route-handlers.ts");
  if (!sameOrigin(request)) return errorResponse(403, "timeline_video_forbidden");
  const { isStaffPreview } = await import("../platform-access.ts");
  if (isStaffPreview(actorResult.actor)) return errorResponse(403, "timeline_video_forbidden");
  const { createSupabaseServerClient } = await import("../supabase/server.ts");
  return { organizationId: actorResult.actor.organizationId, userClient: await createSupabaseServerClient() };
}

async function serviceClient(): Promise<SupabaseClient> {
  const { getPlatformSupabaseBackendConfig } = await import("./platform-supabase-backend-config.ts");
  const { createPlatformSupabaseServiceClient } = await import("./platform-supabase-service-client.ts");
  return createPlatformSupabaseServiceClient(getPlatformSupabaseBackendConfig());
}

const defaultDependencies: TimelineVideoUploadDependencies = {
  authorize: authorizeAdmin,
  knownKeys: () => knownTimelineVideoKeys(),
  async storeObject(objectName, bytes) {
    const [mime] = TIMELINE_VIDEO_MIME_TYPES;
    if (bytes.byteLength <= STANDARD_UPLOAD_MAX_BYTES) {
      const stored = await (await serviceClient()).storage.from(TIMELINE_VIDEO_BUCKET)
        .upload(objectName, bytes, { contentType: mime, cacheControl: "0", upsert: false });
      return !stored.error;
    }
    const { getPlatformSupabaseBackendConfig } = await import("./platform-supabase-backend-config.ts");
    return uploadSupabaseStorageObjectWithTus(bytes, {
      bucketId: TIMELINE_VIDEO_BUCKET, objectName, expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    }, mime, { backendConfig: getPlatformSupabaseBackendConfig, fetch: (input, init) => fetch(input, init), now: Date.now });
  },
  async removeObject(objectName) {
    if (!TIMELINE_VIDEO_OBJECT_PATTERN.test(objectName)) return;
    try {
      await (await serviceClient()).storage.from(TIMELINE_VIDEO_BUCKET).remove([objectName]);
    } catch {
      // Остаток виден в Storage; ссылки на него нет.
    }
  },
  newObjectId: randomUUID,
};
