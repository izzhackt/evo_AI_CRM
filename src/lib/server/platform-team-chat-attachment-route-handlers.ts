import { isStaffPreview } from "../platform-access.ts";
import "server-only";

import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { ActivePlatformActor } from "../platform-auth.ts";
import { UPLOAD_MULTIPART_MAX_BYTES } from "../portal/upload-limits.ts";
import { isTeamChatChannel, staffCanAccessChatChannel, teamChatUuid, type TeamChatChannelKey } from "../platform-team-chat.ts";
import {
  TEAM_CHAT_ATTACHMENT_BUCKET, TEAM_CHAT_ATTACHMENT_MAX_BYTES, checkTeamChatAttachment, cleanTeamChatFileName,
  teamChatBytesMatchMime, type TeamChatAttachmentKind,
} from "../team-chat-attachment-limits.ts";
import { buildStoredDownloadFilename } from "../download-filename.ts";
import { ClamdScanError, scanBytesWithClamd, type ClamdMalwareScanProof } from "./clamd-malware-scanner.ts";
import { applyDownloadName } from "./download-file-name.ts";
import { getPlatformSupabaseBackendConfig } from "./platform-supabase-backend-config.ts";
import { createPlatformSupabaseServiceClient } from "./platform-supabase-service-client.ts";

/**
 * «Командный чат»: загрузка и выдача вложений (миграция 436). Одна точка входа в Storage и ClamAV для чата.
 * Загрузка: резерв в базе (проверка канала и пределов) -> ClamAV -> байты в приватную корзину -> «готово» в базе.
 * Выдача: база проверяет, что человек читает канал и сообщение не удалено; сервер подписывает ссылку на 60 секунд.
 */

const SECURITY_HEADERS = Object.freeze({
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
});
const OBJECT_NAME_PATTERN = /^[0-9a-f]{2}\/[0-9a-f]{62}$/;
const SIGNED_TOKEN_PATTERN = /^[A-Za-z0-9._~-]+$/;

type Authorization =
  | Readonly<{ status: "authorized"; actor: ActivePlatformActor }>
  | Readonly<{ status: "anonymous" | "forbidden" | "unavailable"; actor: null }>;

export type TeamChatAttachmentRouteDependencies = Readonly<{
  authorize(): Promise<Authorization>;
  createUserClient(): Promise<SupabaseClient>;
  createServiceClient(): SupabaseClient;
  scanFile(bytes: Uint8Array): Promise<ClamdMalwareScanProof>;
  supabaseOrigin(): string;
  requestId(): string;
}>;

export type TeamChatAttachmentUploaded = Readonly<{
  id: string; kind: TeamChatAttachmentKind; fileName: string; mimeType: string; byteSize: number; durationMs: number | null;
}>;

type RouteContext = Readonly<{ params: Promise<Readonly<{ attachmentId: string }>> }>;
type RpcError = Readonly<{ code?: string }> | null;

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const reply = (status: number, error: string) => Response.json({ error }, { status, headers: SECURITY_HEADERS });

function rpcFailure(error: RpcError): Response {
  switch (error?.code) {
    case "42501": return reply(403, "forbidden");
    case "P0002": return reply(404, "not_found");
    case "40001": return reply(409, "conflict");
    case "53400": return reply(429, "too_many_uploads");
    default: return error?.code?.startsWith("22") ? reply(400, "invalid") : reply(503, "unavailable");
  }
}

function uploaded(value: unknown): TeamChatAttachmentUploaded | null {
  if (!record(value) || !teamChatUuid(value.id) || typeof value.fileName !== "string" || typeof value.mimeType !== "string"
    || !["file", "image", "pdf", "voice"].includes(String(value.kind)) || !Number.isSafeInteger(value.byteSize)
    || !(value.durationMs === null || Number.isSafeInteger(value.durationMs))) return null;
  return { id: value.id, kind: value.kind as TeamChatAttachmentKind, fileName: value.fileName, mimeType: value.mimeType,
    byteSize: value.byteSize as number, durationMs: value.durationMs as number | null };
}

/** Подписанная ссылка должна вести на наш Storage, в нужную корзину и к нужному объекту, иначе её не отдаём. */
export function teamChatSignedUrlIsSafe(value: unknown, origin: string, objectName: string, download: boolean): string | null {
  if (typeof value !== "string") return null;
  try {
    const configured = new URL(origin);
    const parsed = new URL(value);
    const tokens = parsed.searchParams.getAll("token");
    const keys = [...parsed.searchParams.keys()];
    if (parsed.origin !== configured.origin || parsed.username || parsed.password || parsed.hash
      || parsed.pathname !== `/storage/v1/object/sign/${TEAM_CHAT_ATTACHMENT_BUCKET}/${objectName}`
      || tokens.length !== 1 || !SIGNED_TOKEN_PATTERN.test(tokens[0] ?? "") || (tokens[0] ?? "").length > 8192
      || keys.some((key) => key !== "token" && key !== "download")) return null;
    if (!download && keys.length !== 1) return null;
    return parsed.toString();
  } catch { return null; }
}

async function defaultAuthorize(): Promise<Authorization> {
  const { resolvePlatformActor } = await import("../platform-auth.ts");
  const result = await resolvePlatformActor();
  if (result.status === "anonymous") return { status: "anonymous", actor: null };
  if (result.status === "invalid") return { status: "unavailable", actor: null };
  if (isStaffPreview(result.actor)) return { status: "forbidden", actor: null };
  return { status: "authorized", actor: result.actor };
}

const defaultDependencies: TeamChatAttachmentRouteDependencies = {
  authorize: defaultAuthorize,
  createUserClient: async () => (await import("../supabase/server.ts")).createSupabaseServerClient(),
  createServiceClient: () => createPlatformSupabaseServiceClient(getPlatformSupabaseBackendConfig()),
  scanFile: (bytes) => scanBytesWithClamd(bytes, undefined, { maxBytes: TEAM_CHAT_ATTACHMENT_MAX_BYTES }),
  supabaseOrigin: () => new URL(getPlatformSupabaseBackendConfig().supabaseUrl).origin,
  requestId: randomUUID,
};

function authorizationFailure(status: "anonymous" | "forbidden" | "unavailable"): Response {
  return status === "anonymous" ? reply(401, "authentication_required") : status === "forbidden" ? reply(403, "forbidden") : reply(503, "unavailable");
}

/** POST /api/v3/team-chat-attachments — multipart: channel, requestId, voice ("1"), durationMs, file. */
export function createTeamChatAttachmentUploadHandler(dependencies: TeamChatAttachmentRouteDependencies = defaultDependencies) {
  return async function POST(request: Request): Promise<Response> {
    try {
      const authorization = await dependencies.authorize();
      if (authorization.status !== "authorized") return authorizationFailure(authorization.status);
      const { actor } = authorization;
      const declared = Number(request.headers.get("content-length") ?? "0");
      if (Number.isFinite(declared) && declared > UPLOAD_MULTIPART_MAX_BYTES) return reply(413, "too_large");
      const form = await request.formData();
      const channel = form.get("channel");
      const requestId = form.get("requestId");
      const file = form.get("file");
      if (!isTeamChatChannel(channel) || !teamChatUuid(requestId) || !(file instanceof File)) return reply(400, "invalid");
      if (!staffCanAccessChatChannel(actor, channel as TeamChatChannelKey)) return reply(403, "forbidden");
      const voice = form.get("voice") === "1";
      const rawDuration = form.get("durationMs");
      const durationMs = typeof rawDuration === "string" && /^[1-9]\d{0,6}$/.test(rawDuration) ? Number(rawDuration) : null;
      const check = checkTeamChatAttachment({ size: file.size, type: file.type, voice, durationMs });
      if (!check.ok) return reply(check.reason === "too_large" ? 413 : 400, check.reason);
      const fileName = cleanTeamChatFileName(file.name) ?? (voice ? "voice" : "file");

      const user = await dependencies.createUserClient();
      const reserved = await user.schema("platform").rpc("team_chat_attachment_reserve_v1", {
        p_organization_id: actor.organizationId, p_channel_key: channel, p_request_id: requestId,
        p_input: { fileName, mimeType: check.mimeType, byteSize: file.size, kind: check.kind, durationMs: check.kind === "voice" ? durationMs : null },
      });
      if (reserved.error) return rpcFailure(reserved.error);
      const data = reserved.data;
      if (!record(data) || !teamChatUuid(data.id) || typeof data.objectName !== "string" || !OBJECT_NAME_PATTERN.test(data.objectName)
        || data.bucketId !== TEAM_CHAT_ATTACHMENT_BUCKET) return reply(503, "unavailable");
      const done = uploaded(data);
      if (!done) return reply(503, "unavailable");
      // Повтор того же запроса: файл уже загружен и проверен, второй раз его не сканируем и не пишем.
      if (data.status === "ready" || data.status === "attached") return Response.json({ attachment: done }, { headers: SECURITY_HEADERS });

      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.byteLength !== file.size || !teamChatBytesMatchMime(bytes, check.mimeType)) return reply(400, "type");
      let proof: ClamdMalwareScanProof;
      try { proof = await dependencies.scanFile(bytes); }
      catch (error) { return error instanceof ClamdScanError && error.code === "infected" ? reply(422, "infected") : reply(503, "scan_unavailable"); }

      const service = dependencies.createServiceClient();
      const stored = await service.storage.from(TEAM_CHAT_ATTACHMENT_BUCKET)
        .upload(data.objectName, bytes, { contentType: check.mimeType, upsert: true, cacheControl: "0" });
      if (stored.error) return reply(503, "unavailable");
      const confirmed = await service.schema("platform").rpc("team_chat_attachment_confirm_v1", {
        p_attachment_id: done.id, p_sha256: proof.sha256Hex,
        p_scan: { engine: proof.engine, engineVersion: proof.engineVersion, signatureVersion: proof.signatureVersion, scannedAt: proof.scannedAt },
      });
      if (confirmed.error) {
        await service.storage.from(TEAM_CHAT_ATTACHMENT_BUCKET).remove([data.objectName]).catch(() => undefined);
        return rpcFailure(confirmed.error);
      }
      return Response.json({ attachment: done }, { headers: SECURITY_HEADERS });
    } catch {
      return reply(503, "unavailable");
    }
  };
}

/** GET /api/v3/team-chat-attachments/<id>[?download=1] — 307 на подписанную ссылку на 60 секунд. */
export function createTeamChatAttachmentDownloadHandler(dependencies: TeamChatAttachmentRouteDependencies = defaultDependencies) {
  return async function GET(request: Request, context: RouteContext): Promise<Response> {
    try {
      const authorization = await dependencies.authorize();
      if (authorization.status !== "authorized") return authorizationFailure(authorization.status);
      const attachmentId = (await context.params).attachmentId;
      if (!teamChatUuid(attachmentId)) return reply(400, "invalid");
      const query = new URL(request.url).searchParams;
      const keys = [...query.keys()];
      const download = keys.length === 1 && keys[0] === "download" && query.get("download") === "1";
      if (keys.length > 0 && !download) return reply(400, "invalid");

      const user = await dependencies.createUserClient();
      const granted = await user.schema("platform").rpc("team_chat_attachment_download_v1", {
        p_organization_id: authorization.actor.organizationId, p_attachment_id: attachmentId,
      });
      if (granted.error) return rpcFailure(granted.error);
      const grant = granted.data;
      if (!record(grant) || grant.bucketId !== TEAM_CHAT_ATTACHMENT_BUCKET || typeof grant.objectName !== "string"
        || !OBJECT_NAME_PATTERN.test(grant.objectName) || typeof grant.fileName !== "string" || typeof grant.mimeType !== "string"
        || grant.expiresInSeconds !== 60) return reply(503, "unavailable");

      const signed = await dependencies.createServiceClient().storage.from(TEAM_CHAT_ATTACHMENT_BUCKET)
        .createSignedUrl(grant.objectName, 60, download ? { download: true } : undefined);
      if (signed.error) return reply(503, "unavailable");
      const url = teamChatSignedUrlIsSafe(signed.data.signedUrl, dependencies.supabaseOrigin(), grant.objectName, download);
      if (!url) return reply(503, "unavailable");
      // Имя при скачивании — сохранённое имя файла; ключ объекта в имя не попадает.
      const location = download ? applyDownloadName(url, buildStoredDownloadFilename({ name: grant.fileName, mimeType: grant.mimeType })) : url;
      return new Response(null, { status: 307, headers: { ...SECURITY_HEADERS, Location: location } });
    } catch {
      return reply(503, "unavailable");
    }
  };
}
