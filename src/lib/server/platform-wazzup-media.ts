import "server-only";

import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { CLAMD_MAX_SCAN_BYTES, ClamdScanError, scanBytesWithClamd } from "./clamd-malware-scanner.ts";
import {
  getPlatformMessagingBackendConfig,
  type PlatformMessagingBackendConfig,
} from "./platform-messaging-backend-config.ts";
import { createPlatformSupabaseServiceClient } from "./platform-supabase-service-client.ts";
import { STANDARD_UPLOAD_MAX_BYTES, uploadSupabaseStorageObjectWithTus } from "./platform-storage-resumable-upload.ts";
import { isPlatformWazzupIngressEnabled } from "./platform-wazzup-ingress-config.ts";

/**
 * Вложения WhatsApp продаж из Wazzup: ссылка Wazzup (`contentUri`) -> закрытая корзина Storage (миграция 423).
 * Единственное место, где CRM ходит по этой ссылке. Решение и границы - docs/design/v3/references/2026-12-10-whatsapp-media.md.
 *
 * Порядок на одну работу: взять аренду (`claim_wazzup_media_fetch_v1`) -> скачать с охраной адреса -> определить тип ПО
 * СОДЕРЖИМОМУ -> ClamAV -> положить в корзину -> закончить (`finish_wazzup_media_fetch_v1`, база сверяет объект в Storage).
 *
 * Границы скачивания:
 *  - только https, порт 443, без логина, имя хоста - `wazzup24.com` / `wazzup24.ru` или их поддомен (файлы лежат на
 *    store.wazzup24.com); IP-адреса и любые другие хосты отказ. Редиректы вручную, не больше 2, каждый адрес проверяется так же;
 *  - ключ Wazzup и любые заголовки авторизации НЕ отправляются (ссылка открыта; требует ли она ключ, документация не говорит);
 *  - предел 50 МБ (предел корзины platform-whatsapp-media): по заголовку длины и по прочитанному потоку; таймаут 90 с на всё
 *    скачивание;
 *  - тип - только по сигнатуре файла: фото JPEG/PNG/GIF/WebP, голосовые Ogg, MP3/WAV и M4A, видео MP4, PDF, офисные документы
 *    (OOXML/старый Office) и простой текст как «документ». Остальное и несовпадение с заявленным типом Wazzup - отказ.
 * Журнал и ошибки - только фиксированные слова: ни адреса, ни имени файла, ни текста ответа.
 *
 * `downloadBounded` ходит и по ссылке фото профиля (platform-wazzup-avatar.ts, миграция 481) - со своим правилом адреса
 * (`parseWazzupAvatarUrl`, только store.wazzup24.com) и своими пределами размера и времени.
 */

export const WAZZUP_MEDIA_MAX_BYTES = CLAMD_MAX_SCAN_BYTES;
export const WAZZUP_MEDIA_HOST_SUFFIXES: readonly string[] = Object.freeze(["wazzup24.com", "wazzup24.ru"]);
export const WAZZUP_MEDIA_BUCKET = "platform-whatsapp-media";
const FETCH_TIMEOUT_MS = 90_000;
const MAX_REDIRECTS = 2;
// Аренда покрывает скачивание (90 с), скан (до 30 с) и загрузку в корзину.
const LEASE_SECONDS = 300;
const WORKER_REF = "platform-wazzup-media";
const MAX_URL_LENGTH = 2048;

export class WazzupMediaError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  constructor(code: string, retryable: boolean) {
    super(`wazzup_media_${code}`);
    this.name = "WazzupMediaError";
    this.code = code;
    this.retryable = retryable;
  }
}

/** Адрес файла Wazzup, который разрешено открыть, либо null. */
export function parseWazzupMediaUrl(raw: unknown): URL | null {
  if (typeof raw !== "string" || raw.length < 12 || raw.length > MAX_URL_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password || (url.port !== "" && url.port !== "443")) return null;
  if (!/^[a-z0-9.-]+$/u.test(host) || /^[0-9.]+$/u.test(host)) return null;
  const allowed = WAZZUP_MEDIA_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
  return allowed ? url : null;
}

/** Адрес фото профиля Wazzup: те же границы, что у файла, и хост ровно store.wazzup24.com; иначе null. */
export function parseWazzupAvatarUrl(raw: unknown): URL | null {
  const url = parseWazzupMediaUrl(raw);
  return url?.hostname === "store.wazzup24.com" ? url : null;
}

export type WazzupMediaKind = "image" | "audio" | "video" | "pdf" | "file";
export type WazzupMediaClass = Readonly<{ kind: WazzupMediaKind; mime: string; extension: string }>;

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0): boolean =>
  bytes.byteLength >= offset + signature.length && signature.every((value, index) => bytes[offset + index] === value);
const ascii = (bytes: Uint8Array, offset: number, text: string): boolean =>
  startsWith(bytes, [...text].map((character) => character.charCodeAt(0)), offset);
const REFUSED_DECLARED = /^(?:text\/(?:html|xml|javascript)|application\/(?:json|xml|javascript|x-msdownload|x-sh)|image\/svg)/u;

/**
 * Тип по содержимому, либо null (отказ). `wazzupType` - заявленный Wazzup (image / audio / video / document): для первых
 * трёх сигнатура обязана быть того же вида, `document` принимает любой разрешённый вид.
 */
export function classifyWazzupMedia(
  bytes: Uint8Array,
  declaredContentType: string | null,
  wazzupType: string,
): WazzupMediaClass | null {
  const declared = (declaredContentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (REFUSED_DECLARED.test(declared) || bytes.byteLength < 1) return null;
  let found: WazzupMediaClass | null = null;
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) found = { kind: "image", mime: "image/jpeg", extension: "jpg" };
  else if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) found = { kind: "image", mime: "image/png", extension: "png" };
  else if (ascii(bytes, 0, "GIF87a") || ascii(bytes, 0, "GIF89a")) found = { kind: "image", mime: "image/gif", extension: "gif" };
  else if (ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WEBP")) found = { kind: "image", mime: "image/webp", extension: "webp" };
  else if (ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WAVE")) found = { kind: "audio", mime: "audio/wav", extension: "wav" };
  else if (ascii(bytes, 0, "%PDF-")) found = { kind: "pdf", mime: "application/pdf", extension: "pdf" };
  else if (ascii(bytes, 0, "OggS")) found = { kind: "audio", mime: "audio/ogg", extension: "ogg" };
  else if (ascii(bytes, 0, "ID3") || (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0)) found = { kind: "audio", mime: "audio/mpeg", extension: "mp3" };
  else if (ascii(bytes, 4, "ftyp")) {
    // MP4: видео остаётся видео; звук в MP4 (m4a) - аудио audio/mp4, его играет плеер в чате.
    found = wazzupType === "audio"
      ? { kind: "audio", mime: "audio/mp4", extension: "m4a" }
      : { kind: "video", mime: "video/mp4", extension: "mp4" };
  } else if (wazzupType === "document") {
    const zip = startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]);
    const ole = startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    const plain = (declared === "text/plain" || declared === "text/csv") && !bytes.subarray(0, 4096).includes(0);
    if (zip || ole || plain) found = { kind: "file", mime: "application/octet-stream", extension: "" };
  }
  if (found === null) return null;
  if (wazzupType === "image" && found.kind !== "image") return null;
  if (wazzupType === "audio" && found.kind !== "audio") return null;
  if (wazzupType === "video" && found.kind !== "video") return null;
  return found;
}

const BASE_LABEL: Readonly<Record<WazzupMediaKind, string>> = { image: "foto", audio: "golos", video: "video", pdf: "dokument", file: "fayl" };

/** Имя файла для описания вложения: из заголовка или адреса, очищенное; иначе по виду и id. Не пустое и без `/ \ управляющих`. */
export function wazzupMediaFileName(
  contentDisposition: string | null,
  url: URL,
  classification: WazzupMediaClass,
  mediaId: string,
): string {
  const fromHeader = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/iu.exec(contentDisposition ?? "")?.[1] ?? null;
  const fromQuery = url.searchParams.get("filename");
  let name = fromHeader ?? fromQuery ?? "";
  try {
    name = decodeURIComponent(name);
  } catch {
    // оставляем как есть
  }
  name = name.replace(/[\u0000-\u001f\u007f/\\]/gu, "").replace(/^\.+/u, "").trim().slice(0, 120);
  const dot = name.lastIndexOf(".");
  const stem = (dot > 0 ? name.slice(0, dot) : name).trim();
  const extension = dot > 0 ? name.slice(dot + 1).replace(/[^A-Za-z0-9]/gu, "").slice(0, 8) : "";
  if (classification.kind === "file") {
    if (stem !== "") return extension ? `${stem}.${extension}` : stem;
    return `${BASE_LABEL.file}-${mediaId.slice(0, 6)}${classification.extension ? `.${classification.extension}` : ""}`;
  }
  // Расширение всегда по настоящему типу: имя из ссылки (например «.was» у стикера) ему не верим.
  return `${stem !== "" ? stem : `${BASE_LABEL[classification.kind]}-${mediaId.slice(0, 6)}`}.${classification.extension}`;
}

type Downloaded = Readonly<{ bytes: Uint8Array; contentType: string | null; disposition: string | null; finalUrl: URL }>;

/**
 * Скачивает не больше `maxBytes`. `rule` - другое правило адреса (для каждого редиректа) и другой общий таймаут;
 * без него - правило и 90 секунд вложений. Начальный адрес проверяет вызывающий тем же правилом.
 */
export async function downloadBounded(
  start: URL,
  fetchImpl: (input: URL, init: RequestInit) => Promise<Response>,
  maxBytes: number,
  rule: Readonly<{ parseUrl?: (raw: unknown) => URL | null; timeoutMs?: number }> = {},
): Promise<Downloaded> {
  const parseUrl = rule.parseUrl ?? parseWazzupMediaUrl;
  const signal = AbortSignal.timeout(rule.timeoutMs ?? FETCH_TIMEOUT_MS);
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    let response: Response;
    try {
      response = await fetchImpl(url, { method: "GET", redirect: "manual", signal, headers: { accept: "*/*" } });
    } catch (error) {
      throw new WazzupMediaError(error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network", true);
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      const next = location === null ? null : parseUrl(new URL(location, url).toString());
      void response.body?.cancel().catch(() => undefined);
      if (next === null) throw new WazzupMediaError("redirect_refused", false);
      url = next;
      continue;
    }
    if (response.status === 429 || response.status >= 500) throw new WazzupMediaError("provider_busy", true);
    if (response.status !== 200) throw new WazzupMediaError("link_unavailable", false);
    const declaredLength = Number(response.headers.get("content-length") ?? "");
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) throw new WazzupMediaError("too_large", false);
    if (response.body === null) throw new WazzupMediaError("empty", false);
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          void reader.cancel().catch(() => undefined);
          throw new WazzupMediaError("too_large", false);
        }
        chunks.push(value);
      }
    } catch (error) {
      if (error instanceof WazzupMediaError) throw error;
      throw new WazzupMediaError(error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network", true);
    }
    if (total < 1) throw new WazzupMediaError("empty", false);
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { bytes, contentType: response.headers.get("content-type"), disposition: response.headers.get("content-disposition"), finalUrl: url };
  }
  throw new WazzupMediaError("redirect_refused", false);
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const OBJECT_NAME = /^[0-9a-f]{2}\/[0-9a-f]{62}$/u;

type Claim = Readonly<{
  workId: string; attemptId: string; mediaId: string; objectName: string; contentUri: string; wazzupType: string;
}>;

function readClaim(data: unknown): Claim | null | "invalid" {
  if (!isObject(data) || typeof data.claimed !== "boolean") return "invalid";
  if (!data.claimed) return null;
  const { workId, attemptId, mediaId, objectName, contentUri, wazzupType } = data;
  if (
    typeof workId !== "string" || !UUID.test(workId) || typeof attemptId !== "string" || !UUID.test(attemptId)
    || typeof mediaId !== "string" || !UUID.test(mediaId) || typeof objectName !== "string" || !OBJECT_NAME.test(objectName)
    || typeof contentUri !== "string" || typeof wazzupType !== "string"
  ) return "invalid";
  return { workId, attemptId, mediaId, objectName, contentUri, wazzupType };
}

export type WazzupMediaDependencies = Readonly<{
  environment: Readonly<Record<string, string | undefined>>;
  createServiceClient(config: PlatformMessagingBackendConfig): SupabaseClient;
  fetch(input: URL, init: RequestInit): Promise<Response>;
  scanFile(bytes: Uint8Array): Promise<unknown>;
  now(): number;
  /** Сколько работ взять за один вызов и сколько миллисекунд на них (новые работы после срока не берутся). */
  maxItems: number;
  budgetMs: number;
}>;

export type WazzupMediaReport = Readonly<{
  status: "disabled" | "idle" | "ok" | "failed";
  claimed: number;
  archived: number;
  retryable: number;
  terminal: number;
}>;

export function defaultWazzupMediaDependencies(): WazzupMediaDependencies {
  return {
    environment: process.env,
    createServiceClient: createPlatformSupabaseServiceClient,
    fetch: (input, init) => fetch(input, init),
    scanFile: (bytes) => scanBytesWithClamd(bytes, undefined, { maxBytes: WAZZUP_MEDIA_MAX_BYTES }),
    now: Date.now,
    maxItems: 5,
    budgetMs: 20_000,
  };
}

/** Одна работа целиком. Возвращает слово итога для `finish`; не бросает. */
async function processClaim(
  claim: Claim,
  client: SupabaseClient,
  config: PlatformMessagingBackendConfig,
  dependencies: WazzupMediaDependencies,
): Promise<Readonly<{ outcome: "archived" | "retryable_error" | "terminal_error"; code: string | null; descriptor?: Json }>> {
  try {
    const url = parseWazzupMediaUrl(claim.contentUri);
    if (url === null) throw new WazzupMediaError("link_refused", false);
    const downloaded = await downloadBounded(url, dependencies.fetch, WAZZUP_MEDIA_MAX_BYTES);
    const classification = classifyWazzupMedia(downloaded.bytes, downloaded.contentType, claim.wazzupType);
    if (classification === null) throw new WazzupMediaError("unsupported_type", false);
    try {
      await dependencies.scanFile(downloaded.bytes);
    } catch (error) {
      if (error instanceof ClamdScanError && error.code === "infected") throw new WazzupMediaError("infected", false);
      throw new WazzupMediaError("scan_unavailable", true);
    }
    const storage = client.storage.from(WAZZUP_MEDIA_BUCKET);
    if (downloaded.bytes.byteLength <= STANDARD_UPLOAD_MAX_BYTES) {
      const uploaded = await storage.upload(claim.objectName, downloaded.bytes, {
        contentType: classification.mime,
        cacheControl: "0",
        upsert: false,
      });
      // Объект с таким именем мог остаться от прошлой попытки: `finish` всё равно сверит его размер и тип.
      if (uploaded.error && !/exist|duplicate/iu.test(uploaded.error.message ?? "")) throw new WazzupMediaError("storage", true);
    } else {
      const sent = await uploadSupabaseStorageObjectWithTus(
        downloaded.bytes,
        { bucketId: WAZZUP_MEDIA_BUCKET, objectName: claim.objectName, expiresAt: new Date(dependencies.now() + 10 * 60_000).toISOString() },
        classification.mime,
        { backendConfig: () => ({ supabaseUrl: config.supabaseUrl, supabaseSecretKey: config.supabaseSecretKey }), fetch: (input, init) => dependencies.fetch(input as URL, init), now: dependencies.now },
      );
      if (!sent) throw new WazzupMediaError("storage", true);
    }
    return {
      outcome: "archived",
      code: null,
      descriptor: {
        p_media_kind: classification.kind,
        p_mime_type: classification.mime,
        p_file_name: wazzupMediaFileName(downloaded.disposition, downloaded.finalUrl, classification, claim.mediaId),
        p_size_bytes: downloaded.bytes.byteLength,
      },
    };
  } catch (error) {
    if (error instanceof WazzupMediaError) {
      return { outcome: error.retryable ? "retryable_error" : "terminal_error", code: error.code.replace(/_/gu, "-") };
    }
    return { outcome: "retryable_error", code: "unexpected" };
  }
}

/**
 * Берёт и выполняет до `maxItems` работ. Не бросает: итог - отчёт (счётчики и слово). Вызывается после вебхука (без
 * ожидания) и шагом таймера `evo-whatsapp-health`; аренда в базе не даёт двум вызовам взять одну работу.
 */
export async function runWazzupMediaFetch(overrides: Partial<WazzupMediaDependencies> = {}): Promise<WazzupMediaReport> {
  const dependencies: WazzupMediaDependencies = { ...defaultWazzupMediaDependencies(), ...overrides };
  const report = { claimed: 0, archived: 0, retryable: 0, terminal: 0 };
  const done = (status: WazzupMediaReport["status"]): WazzupMediaReport => Object.freeze({ status, ...report });
  if (!isPlatformWazzupIngressEnabled(dependencies.environment)) return done("disabled");
  let config: PlatformMessagingBackendConfig;
  let client: SupabaseClient;
  try {
    config = getPlatformMessagingBackendConfig(dependencies.environment as NodeJS.ProcessEnv);
    client = dependencies.createServiceClient(config);
  } catch {
    return done("failed");
  }
  const startedAt = dependencies.now();
  const worker = `${WORKER_REF}:${randomUUID().slice(0, 8)}`;
  try {
    while (report.claimed < dependencies.maxItems && dependencies.now() - startedAt < dependencies.budgetMs) {
      const claimResponse = await client.schema("platform").rpc("claim_wazzup_media_fetch_v1", {
        p_organization_id: config.organizationId,
        p_worker_ref: worker,
        p_visibility_timeout_seconds: LEASE_SECONDS,
      });
      if (claimResponse.error) return done("failed");
      const claim = readClaim(claimResponse.data);
      if (claim === "invalid") return done("failed");
      if (claim === null) break;
      report.claimed += 1;
      const result = await processClaim(claim, client, config, dependencies);
      const finishResponse = await client.schema("platform").rpc("finish_wazzup_media_fetch_v1", {
        p_organization_id: config.organizationId,
        p_work_id: claim.workId,
        p_attempt_id: claim.attemptId,
        p_outcome: result.outcome,
        p_error_code: result.code,
        p_media_kind: null,
        p_mime_type: null,
        p_file_name: null,
        p_size_bytes: null,
        ...(result.descriptor ?? {}),
      });
      if (finishResponse.error) {
        // Работа остаётся в аренде и вернётся в очередь сама; объект в корзине при повторе сверится по размеру и типу.
        return done("failed");
      }
      const state = isObject(finishResponse.data) ? finishResponse.data.state : null;
      if (state === "archived") report.archived += 1;
      else if (state === "terminal_error") report.terminal += 1;
      else report.retryable += 1;
    }
  } catch {
    return done("failed");
  }
  return done(report.claimed === 0 ? "idle" : "ok");
}
