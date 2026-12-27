import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { ClamdScanError, scanBytesWithClamd } from "./clamd-malware-scanner.ts";
import {
  getPlatformMessagingBackendConfig,
  type PlatformMessagingBackendConfig,
} from "./platform-messaging-backend-config.ts";
import { createPlatformSupabaseServiceClient } from "./platform-supabase-service-client.ts";
import { isPlatformWazzupIngressEnabled } from "./platform-wazzup-ingress-config.ts";
import {
  classifyWazzupMedia,
  downloadBounded,
  parseWazzupAvatarUrl,
  WAZZUP_MEDIA_BUCKET,
  WazzupMediaError,
} from "./platform-wazzup-media.ts";

/**
 * Фото профиля собеседника в чатах (миграция 482): ссылка Wazzup `contact.avatarUri` -> копия в закрытой корзине
 * `platform-whatsapp-media`. Браузер получает только свой адрес сервера (platform-chat-avatar-route-handlers.ts).
 *
 * Порядок на одну работу - как у вложений: взять аренду (`claim_wazzup_avatar_fetch_v1`, она сама запоминает новые ссылки)
 * -> скачать только со store.wazzup24.com (редиректы проверяются тем же правилом), не больше 1 МиБ и 10 секунд -> тип ПО
 * СОДЕРЖИМОМУ (только картинка) -> ClamAV -> положить в корзину поверх своего же объекта -> закончить
 * (`finish_wazzup_avatar_fetch_v1`, база сверяет объект) -> убрать прежнюю копию.
 * Настроек Wazzup не меняет и ничего не отправляет. В отчёте и журнале - только счётчики и слова.
 */

export const WAZZUP_AVATAR_MAX_BYTES = 1024 * 1024;
const FETCH_TIMEOUT_MS = 10_000;
// Аренда покрывает скачивание (10 с), скан (до 30 с) и загрузку в корзину.
const LEASE_SECONDS = 120;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const OBJECT_NAME = /^[0-9a-f]{2}\/[0-9a-f]{62}$/u;

export type WazzupAvatarDependencies = Readonly<{
  environment: Readonly<Record<string, string | undefined>>;
  createServiceClient(config: PlatformMessagingBackendConfig): SupabaseClient;
  fetch(input: URL, init: RequestInit): Promise<Response>;
  scanFile(bytes: Uint8Array): Promise<unknown>;
  now(): number;
  /** Сколько фото взять за один вызов и сколько миллисекунд на них (новые после срока не берутся). */
  maxItems: number;
  budgetMs: number;
}>;

export type WazzupAvatarReport = Readonly<{
  status: "disabled" | "idle" | "ok" | "failed";
  claimed: number;
  stored: number;
  retryable: number;
  refused: number;
}>;

export function defaultWazzupAvatarDependencies(): WazzupAvatarDependencies {
  return {
    environment: process.env,
    createServiceClient: createPlatformSupabaseServiceClient,
    fetch: (input, init) => fetch(input, init),
    scanFile: (bytes) => scanBytesWithClamd(bytes, undefined, { maxBytes: WAZZUP_AVATAR_MAX_BYTES }),
    now: Date.now,
    maxItems: 10,
    budgetMs: 8_000,
  };
}

type Claim = Readonly<{ conversationId: string; leaseId: string; objectName: string; contentUri: string }>;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function readClaim(data: unknown): Claim | null | "invalid" {
  if (!isObject(data) || typeof data.claimed !== "boolean") return "invalid";
  if (!data.claimed) return null;
  const { conversationId, leaseId, objectName, contentUri } = data;
  if (
    typeof conversationId !== "string" || !UUID.test(conversationId) || typeof leaseId !== "string" || !UUID.test(leaseId)
    || typeof objectName !== "string" || !OBJECT_NAME.test(objectName) || typeof contentUri !== "string"
  ) return "invalid";
  return { conversationId, leaseId, objectName, contentUri };
}

type Finish = Readonly<
  | { p_outcome: "stored"; p_error_code: null; p_mime_type: string; p_size_bytes: number }
  | { p_outcome: "retry" | "refused"; p_error_code: string; p_mime_type: null; p_size_bytes: null }
>;

const failure = (outcome: "retry" | "refused", code: string): Finish =>
  ({ p_outcome: outcome, p_error_code: code, p_mime_type: null, p_size_bytes: null });

/** Одно фото целиком. Возвращает слова для `finish`; не бросает. */
async function processClaim(claim: Claim, client: SupabaseClient, dependencies: WazzupAvatarDependencies): Promise<Finish> {
  try {
    const url = parseWazzupAvatarUrl(claim.contentUri);
    if (url === null) return failure("refused", "link-refused");
    const downloaded = await downloadBounded(url, dependencies.fetch, WAZZUP_AVATAR_MAX_BYTES, {
      parseUrl: parseWazzupAvatarUrl,
      timeoutMs: FETCH_TIMEOUT_MS,
    });
    const classification = classifyWazzupMedia(downloaded.bytes, downloaded.contentType, "image");
    if (classification === null) return failure("refused", "unsupported-type");
    try {
      await dependencies.scanFile(downloaded.bytes);
    } catch (error) {
      return error instanceof ClamdScanError && error.code === "infected"
        ? failure("refused", "infected")
        : failure("retry", "scan-unavailable");
    }
    // То же имя - та же ссылка того же чата: повтор после обрыва пишет поверх, `finish` сверит размер и тип.
    const uploaded = await client.storage.from(WAZZUP_MEDIA_BUCKET).upload(claim.objectName, downloaded.bytes, {
      contentType: classification.mime,
      cacheControl: "0",
      upsert: true,
    });
    if (uploaded.error) return failure("retry", "storage");
    return { p_outcome: "stored", p_error_code: null, p_mime_type: classification.mime, p_size_bytes: downloaded.bytes.byteLength };
  } catch (error) {
    if (error instanceof WazzupMediaError) {
      return failure(error.retryable ? "retry" : "refused", error.code.replace(/_/gu, "-"));
    }
    return failure("retry", "unexpected");
  }
}

/** Прежняя копия чата после замены; не вышло - останется в закрытой корзине без ссылок на неё. */
async function removeReplaced(client: SupabaseClient, previous: unknown, current: string): Promise<void> {
  if (typeof previous !== "string" || !OBJECT_NAME.test(previous) || previous === current) return;
  try {
    await client.storage.from(WAZZUP_MEDIA_BUCKET).remove([previous]);
  } catch {
    // Новое фото уже сохранено: ошибка уборки ничего не меняет.
  }
}

/**
 * Берёт и выполняет до `maxItems` фото. Не бросает: итог - отчёт (счётчики и слово). Вызывается после вебхука (без
 * ожидания) и шагом таймера `evo-whatsapp-health`; аренда в базе не даёт двум вызовам взять один чат.
 */
export async function runWazzupAvatarFetch(overrides: Partial<WazzupAvatarDependencies> = {}): Promise<WazzupAvatarReport> {
  const dependencies: WazzupAvatarDependencies = { ...defaultWazzupAvatarDependencies(), ...overrides };
  const report = { claimed: 0, stored: 0, retryable: 0, refused: 0 };
  const done = (status: WazzupAvatarReport["status"]): WazzupAvatarReport => Object.freeze({ status, ...report });
  try {
    if (!isPlatformWazzupIngressEnabled(dependencies.environment)) return done("disabled");
    const config = getPlatformMessagingBackendConfig(dependencies.environment as NodeJS.ProcessEnv);
    const client = dependencies.createServiceClient(config);
    const startedAt = dependencies.now();
    while (report.claimed < dependencies.maxItems && dependencies.now() - startedAt < dependencies.budgetMs) {
      const claimResponse = await client.schema("platform").rpc("claim_wazzup_avatar_fetch_v1", {
        p_organization_id: config.organizationId,
        p_lease_seconds: LEASE_SECONDS,
      });
      if (claimResponse.error) return done("failed");
      const claim = readClaim(claimResponse.data);
      if (claim === "invalid") return done("failed");
      if (claim === null) break;
      report.claimed += 1;
      const finishResponse = await client.schema("platform").rpc("finish_wazzup_avatar_fetch_v1", {
        p_organization_id: config.organizationId,
        p_conversation_id: claim.conversationId,
        p_lease_id: claim.leaseId,
        ...(await processClaim(claim, client, dependencies)),
      });
      // Аренда вернётся в очередь сама; объект в корзине при повторе перепишется и сверится.
      if (finishResponse.error) return done("failed");
      const finished = isObject(finishResponse.data) ? finishResponse.data : {};
      if (finished.state === "stored") {
        report.stored += 1;
        await removeReplaced(client, finished.previousObjectName, claim.objectName);
      } else if (finished.state === "refused") report.refused += 1;
      else report.retryable += 1;
    }
  } catch {
    return done("failed");
  }
  return done(report.claimed === 0 ? "idle" : "ok");
}
