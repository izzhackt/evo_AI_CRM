import "server-only";

import { isQuickReplyMime, type QuickReplyMime } from "../v3/quick-reply-packages.ts";
import { applyDownloadName } from "./download-file-name.ts";
import { getPlatformSupabaseBackendConfig } from "./platform-supabase-backend-config.ts";
import { createPlatformSupabaseServiceClient } from "./platform-supabase-service-client.ts";

/**
 * Ссылка, по которой Wazzup скачивает файл из быстрых ответов (миграции 462 и 506): фото, видео или PDF до 10 МБ. Файл
 * «Базы знаний» лежит частями в закрытой корзине, поэтому перед отправкой он собирается в один объект отдельной закрытой корзины. Наружу уходит только подписанная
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
  exists(path: string): Promise<boolean>;
  upload(path: string, bytes: Uint8Array, mime: QuickReplyMime): Promise<{ error: { statusCode?: string | number; message?: string } | null }>;
  createSignedUrl(path: string, seconds: number): Promise<{ data: { signedUrl: string } | null; error: unknown }>;
}>;
export type QuickReplyOutboundDependencies = Readonly<{
  blobBytes: (blob: unknown) => Promise<Uint8Array>;
  storage: () => QuickReplyOutboundStorage;
  /** Чья авторизация: быстрого ответа сотрудника (по умолчанию) или части ночного пакета. Обе отвечают одной формой. */
  lookup: "quick_reply_file_send_v1" | "ai_autosend_part_file_v1";
}>;

const LATIN: Readonly<Record<string, string>> = Object.fromEntries(
  "а:a б:b в:v г:g д:d е:e ё:e ж:zh з:z и:i й:y к:k л:l м:m н:n о:o п:p р:r с:s т:t у:u ф:f х:h ц:ts ч:ch ш:sh щ:sch ы:y э:e ю:yu я:ya ң:ng ө:o ү:u"
    .split(" ").map((pair) => pair.split(":")),
);

/** Имя в пути объекта: только латиница, расширение файла. Настоящее имя идёт в параметре `download`. */
export function quickReplyObjectName(fileName: string): string {
  const ext = /\.(pdf|jpe?g|png|mp4)$/iu.exec(fileName)?.[1].toLowerCase() ?? "pdf";
  const stem = Array.from(fileName.replace(/\.(pdf|jpe?g|png|mp4)$/iu, "").toLocaleLowerCase("ru"), (char) => LATIN[char] ?? char)
    .join("").normalize("NFKD").replace(/[^a-z0-9]+/gu, "-").replace(/^-+|-+$/gu, "").slice(0, 80);
  return `${stem || "document"}.${ext}`;
}

export function quickReplyObjectPath(organizationId: string, blobId: string, fileName: string): string {
  return `${organizationId}/${blobId}/${quickReplyObjectName(fileName)}`;
}

const copies = new Map<string, Promise<void>>();

/**
 * Один объект на файл: уже лежит — не собирается заново. Одновременные первые переходы по ссылке делят одну сборку.
 * Блоб неизменяем, а путь строится от него, поэтому «уже лежит» при записи — тот же самый файл.
 */
export async function ensureQuickReplyObject(
  storage: QuickReplyOutboundStorage,
  path: string,
  mime: QuickReplyMime,
  bytes: () => Promise<Uint8Array>,
): Promise<void> {
  let pending = copies.get(path);
  if (!pending) {
    pending = (async () => {
      if (await storage.exists(path)) return;
      uploadedOrSame(await storage.upload(path, await bytes(), mime));
    })().finally(() => copies.delete(path));
    copies.set(path, pending);
  }
  await pending;
}

function uploadedOrSame(uploaded: { error: { statusCode?: string | number; message?: string } | null }): void {
  if (uploaded.error && String(uploaded.error.statusCode) !== "409" && !/already exists|duplicate/iu.test(uploaded.error.message ?? "")) {
    throw new Error("quick_reply_file_copy_failed");
  }
}

export async function quickReplyKnowledgeBytes(blob: unknown): Promise<Uint8Array> {
  const { knowledgeBlobStream } = await import("./knowledge-library/storage.ts");
  return new Uint8Array(await new Response(knowledgeBlobStream(blob as never)).arrayBuffer());
}

export function quickReplyServiceStorage(): QuickReplyOutboundStorage {
  const bucket = createPlatformSupabaseServiceClient(getPlatformSupabaseBackendConfig()).storage.from(QUICK_REPLY_OUTBOUND_BUCKET);
  return {
    exists: async (path) => (await bucket.exists(path)).data === true,
    upload: (path, bytes, mime) => bucket.upload(path, bytes, { contentType: mime, upsert: false }),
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
    .rpc(dependencies.lookup ?? "quick_reply_file_send_v1", { p_organization_id: organizationId, p_authorization_id: authorizationId });
  if (error) throw new Error("quick_reply_file_lookup_failed");
  if (data === null) return null;
  // База до 506 тип не называет: тогда это PDF.
  const { fileName, blob, mime = "application/pdf" } = data as { fileName?: unknown; blob?: StoredBlob; mime?: unknown };
  if (typeof fileName !== "string" || !isQuickReplyMime(mime) || !blob || blob.organization_id !== organizationId || typeof blob.id !== "string") {
    throw new Error("quick_reply_file_lookup_failed");
  }
  const storage = (dependencies.storage ?? quickReplyServiceStorage)();
  const bytes = await (dependencies.blobBytes ?? quickReplyKnowledgeBytes)(blob);
  const path = quickReplyObjectPath(organizationId, blob.id, fileName);
  // Блоб неизменяем, а путь строится от него: «уже лежит» — тот же самый файл.
  uploadedOrSame(await storage.upload(path, bytes, mime));
  const signed = await storage.createSignedUrl(path, QUICK_REPLY_LINK_SECONDS);
  if (signed.error || !signed.data) throw new Error("quick_reply_file_link_failed");
  return applyDownloadName(signed.data.signedUrl, fileName);
}
