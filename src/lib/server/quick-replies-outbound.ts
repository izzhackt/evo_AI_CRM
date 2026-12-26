import "server-only";

import { applyDownloadName } from "./download-file-name.ts";
import { getPlatformSupabaseBackendConfig } from "./platform-supabase-backend-config.ts";
import { createPlatformSupabaseServiceClient } from "./platform-supabase-service-client.ts";

/**
 * Ссылка, по которой Wazzup скачивает PDF из быстрых ответов (миграция 462). Файл «Базы знаний» лежит частями в закрытой
 * корзине, поэтому перед отправкой он собирается в один объект отдельной закрытой корзины. Наружу уходит только подписанная
 * ссылка на 10 минут: нового входа без логина нет. null — за этой авторизацией нет файла, это обычный текст.
 */
export const QUICK_REPLY_OUTBOUND_BUCKET = "platform-quick-reply-outbound";
export const QUICK_REPLY_LINK_SECONDS = 600;

export type QuickReplyFileUrlResolver = (serviceClient: unknown, organizationId: string, authorizationId: string) => Promise<string | null>;

type StoredBlob = Readonly<{ id: string; organization_id: string }>;
type ServiceRpc = {
  schema(name: "platform"): { rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }> };
};
export type QuickReplyOutboundStorage = Readonly<{
  upload(path: string, bytes: Uint8Array): Promise<{ error: { statusCode?: string | number; message?: string } | null }>;
  createSignedUrl(path: string, seconds: number): Promise<{ data: { signedUrl: string } | null; error: unknown }>;
}>;
export type QuickReplyOutboundDependencies = Readonly<{
  blobBytes: (blob: unknown) => Promise<Uint8Array>;
  storage: () => QuickReplyOutboundStorage;
}>;

const LATIN: Readonly<Record<string, string>> = Object.fromEntries(
  "а:a б:b в:v г:g д:d е:e ё:e ж:zh з:z и:i й:y к:k л:l м:m н:n о:o п:p р:r с:s т:t у:u ф:f х:h ц:ts ч:ch ш:sh щ:sch ы:y э:e ю:yu я:ya ң:ng ө:o ү:u"
    .split(" ").map((pair) => pair.split(":")),
);

/** Имя в пути объекта: только латиница. Настоящее имя файла идёт в параметре `download`. */
export function quickReplyObjectName(fileName: string): string {
  const stem = Array.from(fileName.replace(/\.pdf$/iu, "").toLocaleLowerCase("ru"), (char) => LATIN[char] ?? char)
    .join("").normalize("NFKD").replace(/[^a-z0-9]+/gu, "-").replace(/^-+|-+$/gu, "").slice(0, 80);
  return `${stem || "document"}.pdf`;
}

async function knowledgeBytes(blob: unknown): Promise<Uint8Array> {
  const { knowledgeBlobStream } = await import("./knowledge-library/storage.ts");
  return new Uint8Array(await new Response(knowledgeBlobStream(blob as never)).arrayBuffer());
}

function serviceStorage(): QuickReplyOutboundStorage {
  const bucket = createPlatformSupabaseServiceClient(getPlatformSupabaseBackendConfig()).storage.from(QUICK_REPLY_OUTBOUND_BUCKET);
  return {
    upload: (path, bytes) => bucket.upload(path, bytes, { contentType: "application/pdf", upsert: false }),
    createSignedUrl: (path, seconds) => bucket.createSignedUrl(path, seconds),
  };
}

export async function resolveQuickReplyFileUrl(
  serviceClient: unknown,
  organizationId: string,
  authorizationId: string,
  dependencies: Partial<QuickReplyOutboundDependencies> = {},
): Promise<string | null> {
  const { data, error } = await (serviceClient as ServiceRpc).schema("platform")
    .rpc("quick_reply_file_send_v1", { p_organization_id: organizationId, p_authorization_id: authorizationId });
  if (error) throw new Error("quick_reply_file_lookup_failed");
  if (data === null) return null;
  const { fileName, blob } = data as { fileName?: unknown; blob?: StoredBlob };
  if (typeof fileName !== "string" || !blob || blob.organization_id !== organizationId || typeof blob.id !== "string") {
    throw new Error("quick_reply_file_lookup_failed");
  }
  const storage = (dependencies.storage ?? serviceStorage)();
  const bytes = await (dependencies.blobBytes ?? knowledgeBytes)(blob);
  const path = `${organizationId}/${blob.id}/${quickReplyObjectName(fileName)}`;
  // Блоб неизменяем, а путь строится от него: «уже лежит» — тот же самый файл.
  const uploaded = await storage.upload(path, bytes);
  if (uploaded.error && String(uploaded.error.statusCode) !== "409" && !/already exists|duplicate/iu.test(uploaded.error.message ?? "")) {
    throw new Error("quick_reply_file_copy_failed");
  }
  const signed = await storage.createSignedUrl(path, QUICK_REPLY_LINK_SECONDS);
  if (signed.error || !signed.data) throw new Error("quick_reply_file_link_failed");
  return applyDownloadName(signed.data.signedUrl, fileName);
}
