import "server-only";

import { createHash } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { isStaffPreview, staffHasPermission } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import { teamChatUuid as uuid } from "../platform-team-chat.ts";
import {
  QUICK_REPLIES_EDIT_PERMISSION, QUICK_REPLY_PDF_MAX_BYTES, QUICK_REPLY_TITLE_LIMIT, quickReplyFailure, quickReplyPdfProblem,
  type QuickReplyFailure,
} from "../v3/quick-replies-editor.ts";
import { QUICK_REPLY_FILE_MAX_BYTES, isQuickReplyMime, quickReplyFileName, sniffQuickReplyMime } from "../v3/quick-reply-packages.ts";
import { ClamdScanError, scanBytesWithClamd } from "./clamd-malware-scanner.ts";
import {
  QUICK_REPLY_LINK_SECONDS, ensureQuickReplyObject, quickReplyKnowledgeBytes, quickReplyObjectPath, quickReplyServiceStorage,
} from "./quick-replies-outbound.ts";
import type { KnowledgeBlob } from "../knowledge-library-contract.ts";
import { isStaffOrigin } from "./knowledge-library/same-origin.ts";
import { getPlatformSupabaseBackendConfig } from "./platform-supabase-backend-config.ts";
import { createPlatformSupabaseServiceClient } from "./platform-supabase-service-client.ts";

/**
 * «Быстрые ответы»: загрузка и просмотр файлов (миграции 461 и 506).
 * Загрузка: право сотрудника -> размер и настоящий тип по байтам -> ClamAV -> части в закрытое хранилище «Базы знаний».
 * Файл пакета (`/uploads`) получает только место в хранилище, пакет сохраняется отдельно; прежняя загрузка презентации
 * (`/files`) сразу кладёт PDF в папку (`version: own` — в свою версию сотрудника, миграция 498).
 * Место под байты заводит только сервер (service_role), а база ещё раз проверяет сотрудника.
 */

const HEADERS = Object.freeze({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
const PART_SIZE = 8 * 1024 * 1024;

type Authorization =
  | Readonly<{ status: "authorized"; actor: ActivePlatformActor }>
  | Readonly<{ status: "anonymous" | "forbidden" | "unavailable"; actor: null }>;

export type QuickReplyFileDependencies = Readonly<{
  authorize(): Promise<Authorization>;
  createUserClient(): Promise<SupabaseClient>;
  createServiceClient(): SupabaseClient;
  scanFile(bytes: Uint8Array): Promise<unknown>;
  storePart(organizationId: string, blob: KnowledgeBlob, index: number, bytes: Uint8Array): Promise<void>;
  blobStream(blob: KnowledgeBlob): Promise<ReadableStream<Uint8Array>>;
  /** Короткая подписанная ссылка на видео: плееру нужны запросы диапазонов (Safari), потоковый ответ их не даёт. */
  videoUrl(organizationId: string, blob: KnowledgeBlob, fileName: string): Promise<string>;
}>;

async function defaultAuthorize(): Promise<Authorization> {
  const { resolvePlatformActor } = await import("../platform-auth.ts");
  const result = await resolvePlatformActor();
  if (result.status === "anonymous") return { status: "anonymous", actor: null };
  if (result.status === "invalid") return { status: "unavailable", actor: null };
  return { status: "authorized", actor: result.actor };
}

const defaultDependencies: QuickReplyFileDependencies = {
  authorize: defaultAuthorize,
  createUserClient: async () => (await import("../supabase/server.ts")).createSupabaseServerClient(),
  createServiceClient: () => createPlatformSupabaseServiceClient(getPlatformSupabaseBackendConfig()),
  scanFile: (bytes) => scanBytesWithClamd(bytes, undefined, { maxBytes: QUICK_REPLY_FILE_MAX_BYTES }),
  storePart: async (organizationId, blob, index, bytes) =>
    (await import("./knowledge-library/storage.ts")).storeKnowledgePart(organizationId, blob, index, bytes),
  blobStream: async (blob) => (await import("./knowledge-library/storage.ts")).knowledgeBlobStream(blob),
  videoUrl: async (organizationId, blob, fileName) => {
    const storage = quickReplyServiceStorage();
    const path = quickReplyObjectPath(organizationId, blob.id, fileName);
    await ensureQuickReplyObject(storage, path, "video/mp4", () => quickReplyKnowledgeBytes(blob));
    const signed = await storage.createSignedUrl(path, QUICK_REPLY_LINK_SECONDS);
    if (signed.error || !signed.data) throw new Error("quick_reply_video_sign_failed");
    return signed.data.signedUrl;
  },
};

const fail = (status: number, error: QuickReplyFailure | "authentication_required") => Response.json({ error }, { status, headers: HEADERS });

function rpcFailure(code: string | undefined): Response {
  const failure = quickReplyFailure(code);
  const status = {
    forbidden: 403, conflict: 409, not_found: 404, invalid: 400, not_pdf: 400, bad_type: 400, limit: 409, folder: 409, infected: 422,
    too_large: 413, unavailable: 503,
  }[failure];
  return fail(status, failure);
}

async function editor(dependencies: QuickReplyFileDependencies): Promise<ActivePlatformActor | Response> {
  const authorization = await dependencies.authorize();
  if (authorization.status === "anonymous") return fail(401, "authentication_required");
  if (authorization.status === "unavailable") return fail(503, "unavailable");
  if (authorization.status !== "authorized" || !staffHasPermission(authorization.actor, QUICK_REPLIES_EDIT_PERMISSION)) return fail(403, "forbidden");
  return authorization.actor;
}

/** Проверенные байты в закрытом хранилище «Базы знаний»: ClamAV, место, части, подтверждение. Отказ — готовый ответ. */
async function storeCleanBytes(
  dependencies: QuickReplyFileDependencies, actor: ActivePlatformActor, bytes: Uint8Array,
): Promise<KnowledgeBlob | Response> {
  try { await dependencies.scanFile(bytes); }
  catch (error) { return error instanceof ClamdScanError && error.code === "infected" ? fail(422, "infected") : fail(503, "unavailable"); }

  const service = dependencies.createServiceClient().schema("platform");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const reserved = await service.rpc("quick_replies_blob_reserve_v1", {
    p_organization_id: actor.organizationId, p_membership_id: actor.membershipId, p_sha256: sha256, p_byte_size: bytes.length,
  });
  if (reserved.error) return rpcFailure(reserved.error.code);
  const blob = reserved.data as KnowledgeBlob;
  for (let index = 0; index * PART_SIZE < bytes.length; index++) {
    await dependencies.storePart(actor.organizationId, blob, index, bytes.subarray(index * PART_SIZE, (index + 1) * PART_SIZE));
  }
  const completed = await service.rpc("kb_storage_verified_v1", {
    p_organization_id: actor.organizationId, p_blob_id: blob.id, p_part_index: null,
    p_sha256: sha256, p_byte_size: bytes.length, p_complete: true, p_scan_status: "clean",
  });
  return completed.error ? rpcFailure(completed.error.code) : blob;
}

/** POST /api/v3/quick-replies/uploads — multipart: file. Отдаёт место файла; сам пакет сохраняется отдельно. */
export function createQuickReplyUploadHandler(dependencies: QuickReplyFileDependencies = defaultDependencies) {
  return async function POST(request: Request): Promise<Response> {
    try {
      if (!isStaffOrigin(request)) return fail(403, "forbidden");
      const actor = await editor(dependencies);
      if (actor instanceof Response) return actor;
      if (isStaffPreview(actor)) return fail(403, "forbidden");
      const declared = Number(request.headers.get("content-length") ?? "0");
      if (declared > QUICK_REPLY_FILE_MAX_BYTES + 100_000) return fail(413, "too_large");
      const file = (await request.formData()).get("file");
      if (!(file instanceof File) || file.size === 0) return fail(400, "invalid");
      if (file.size > QUICK_REPLY_FILE_MAX_BYTES) return fail(413, "too_large");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const mime = sniffQuickReplyMime(bytes);
      if (mime === null) return fail(400, "bad_type");
      const blob = await storeCleanBytes(dependencies, actor, bytes);
      if (blob instanceof Response) return blob;
      return Response.json(
        { uploaded: { blobId: blob.id, name: quickReplyFileName(file.name, mime), mime, byteSize: bytes.length } },
        { headers: HEADERS },
      );
    } catch {
      return fail(503, "unavailable");
    }
  };
}

/** POST /api/v3/quick-replies/files — multipart: requestId, title, version, file; для замены файла ещё id и expectedVersion. */
export function createQuickReplyFileUploadHandler(dependencies: QuickReplyFileDependencies = defaultDependencies) {
  return async function POST(request: Request): Promise<Response> {
    try {
      if (!isStaffOrigin(request)) return fail(403, "forbidden");
      const actor = await editor(dependencies);
      if (actor instanceof Response) return actor;
      if (isStaffPreview(actor)) return fail(403, "forbidden");
      const declared = Number(request.headers.get("content-length") ?? "0");
      if (declared > QUICK_REPLY_PDF_MAX_BYTES + 100_000) return fail(413, "too_large");
      const form = await request.formData();
      const requestId = form.get("requestId");
      const title = String(form.get("title") ?? "").trim();
      const id = form.get("id");
      const expected = form.get("expectedVersion");
      const version = form.get("version") ?? "common";
      const file = form.get("file");
      const replacing = id !== null || expected !== null;
      if (!uuid(requestId) || (version !== "own" && version !== "common") || !(file instanceof File) || !title || title.length > QUICK_REPLY_TITLE_LIMIT
        || (replacing && (!uuid(id) || !/^[1-9]\d{0,8}$/.test(String(expected))))) return fail(400, "invalid");
      if (file.size > QUICK_REPLY_PDF_MAX_BYTES) return fail(413, "too_large");
      if (quickReplyPdfProblem(file) !== null) return fail(400, "not_pdf");
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (sniffQuickReplyMime(bytes) !== "application/pdf") return fail(400, "not_pdf");
      const blob = await storeCleanBytes(dependencies, actor, bytes);
      if (blob instanceof Response) return blob;
      const service = dependencies.createServiceClient().schema("platform");
      const saved = await service.rpc(version === "own" ? "quick_replies_own_file_save_v1" : "quick_replies_file_save_v1", {
        p_organization_id: actor.organizationId, p_membership_id: actor.membershipId, p_request_id: requestId,
        p_command: { title, blobId: blob.id, ...(replacing ? { id, expectedVersion: Number(expected) } : {}) },
      });
      if (saved.error) return rpcFailure(saved.error.code);
      return Response.json({ saved: saved.data }, { headers: HEADERS });
    } catch {
      return fail(503, "unavailable");
    }
  };
}

/** GET /api/v3/quick-replies/files/<id> — файл для просмотра сотрудником; база отдаёт только общие и его собственные. */
export function createQuickReplyFileViewHandler(dependencies: QuickReplyFileDependencies = defaultDependencies) {
  return async function GET(_request: Request, context: Readonly<{ params: Promise<Readonly<{ nodeId: string }>> }>): Promise<Response> {
    try {
      const actor = await editor(dependencies);
      if (actor instanceof Response) return actor;
      const { nodeId } = await context.params;
      if (!uuid(nodeId)) return fail(400, "invalid");
      const user = await dependencies.createUserClient();
      const found = await user.schema("platform").rpc("quick_replies_file_v1", { p_organization_id: actor.organizationId, p_node_id: nodeId });
      if (found.error) return rpcFailure(found.error.code);
      // Файл пакета называет свой тип и имя; прежний PDF папки — только название.
      const { title, blob, mime, name } = found.data as { title: string; blob: KnowledgeBlob; mime?: unknown; name?: unknown };
      const type = isQuickReplyMime(mime) ? mime : "application/pdf";
      const fileName = typeof name === "string" && name ? name : `${title.replace(/\.pdf$/i, "")}.pdf`;
      // «Смотреть как» ничего не пишет, в том числе копию для ссылки: там видео идёт потоком.
      if (type === "video/mp4" && !actor.viewOnly) {
        return new Response(null, { status: 302, headers: { ...HEADERS, Location: await dependencies.videoUrl(actor.organizationId, blob, fileName) } });
      }
      return new Response(await dependencies.blobStream(blob), {
        headers: {
          ...HEADERS, "Content-Type": type, "Content-Length": String(blob.byte_size),
          "Content-Disposition": `inline; filename="file.${type.split("/")[1]}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        },
      });
    } catch {
      return fail(503, "unavailable");
    }
  };
}
