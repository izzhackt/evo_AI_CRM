import "server-only";

import { createHash } from "node:crypto";

import {
  createRecoveryRateLimiter,
  recoveryClientIpKey,
  type RecoveryRateLimit,
  type RecoveryRateLimiter,
} from "../student-password-recovery-rate-limit.ts";
import { isQuickReplyMime, type QuickReplyMime } from "../v3/quick-reply-packages.ts";
import {
  ensureQuickReplyObject,
  quickReplyKnowledgeBytes,
  quickReplyObjectPath,
  quickReplyServiceStorage,
  type QuickReplyOutboundStorage,
} from "./quick-replies-outbound.ts";

/**
 * Ссылка клиента на файл пакета больше 10 МБ (миграция 506): `/f/<код>` перенаправляет на подписанную ссылку закрытой
 * корзины на час. Входа нет — код из 32 знаков знает только получатель; база проверяет на каждый переход, лежит ли файл
 * всё ещё в живом пакете, и отдаёт его только по хешу кода. Приложение код и подписанную ссылку в журнал не пишет, а на
 * границе запросы `/f/*` не журналируются, когда там стоит `log_skip` из deploy/edge (ставится отдельно от выпуска).
 */
export const QUICK_REPLY_CLIENT_LINK_SECONDS = 3600;
/** Видеоплеер телефона спрашивает файл много раз, поэтому предел щедрый. */
export const QUICK_REPLY_LINK_RATE: RecoveryRateLimit = Object.freeze({ limit: 300, windowMs: 10 * 60_000 });
const CODE = /^[0-9a-f]{32}$/u;
const HEADERS = Object.freeze({
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
});

export type QuickReplyLinkTarget = Readonly<{ organizationId: string; fileName: string; mime: QuickReplyMime; blob: Readonly<{ id: string; organization_id: string }> }>;
export type QuickReplyLinkDependencies = Readonly<{
  /** null — такого кода нет или файл убран; ошибка — база не ответила. */
  lookup: (codeSha256: string) => Promise<QuickReplyLinkTarget | null>;
  storage: () => QuickReplyOutboundStorage;
  blobBytes: (blob: unknown) => Promise<Uint8Array>;
  limiter: RecoveryRateLimiter;
}>;

type ServiceRpc = {
  schema(name: "platform"): { rpc(name: string, args: Record<string, unknown>): { abortSignal(signal: AbortSignal): PromiseLike<{ data: unknown; error: unknown }> } };
};

async function lookupQuickReplyLink(codeSha256: string): Promise<QuickReplyLinkTarget | null> {
  const [{ createPlatformSupabaseServiceClient }, { getPlatformSupabaseBackendConfig }] = await Promise.all([
    import("./platform-supabase-service-client.ts"),
    import("./platform-supabase-backend-config.ts"),
  ]);
  const service = createPlatformSupabaseServiceClient(getPlatformSupabaseBackendConfig()) as unknown as ServiceRpc;
  const { data, error } = await service.schema("platform")
    .rpc("quick_reply_link_target_v1", { p_code_sha256: codeSha256 })
    .abortSignal(AbortSignal.timeout(10_000));
  if (error) throw new Error("quick_reply_link_lookup_failed");
  if (data === null) return null;
  const { organizationId, fileName, mime, blob } = data as Partial<QuickReplyLinkTarget>;
  if (typeof organizationId !== "string" || typeof fileName !== "string" || !isQuickReplyMime(mime)
    || !blob || typeof blob.id !== "string" || blob.organization_id !== organizationId) {
    throw new Error("quick_reply_link_lookup_failed");
  }
  return { organizationId, fileName, mime, blob };
}

function message(status: number, text: string, headers: Readonly<Record<string, string>> = {}): Response {
  const body = `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">`
    + `<title>EVO Admissions</title><body style="font:16px/1.5 system-ui;margin:0;padding:32px 20px;color:#202020"><p>${text}</p></body></html>`;
  return new Response(body, { status, headers: { ...HEADERS, ...headers, "Content-Type": "text/html; charset=utf-8" } });
}

export function createQuickReplyLinkHandler(dependencies: Partial<QuickReplyLinkDependencies> = {}) {
  const lookup = dependencies.lookup ?? lookupQuickReplyLink;
  const storage = dependencies.storage ?? quickReplyServiceStorage;
  const blobBytes = dependencies.blobBytes ?? quickReplyKnowledgeBytes;
  const limiter = dependencies.limiter ?? createRecoveryRateLimiter();
  return async (request: Request, code: string): Promise<Response> => {
    if (!CODE.test(code)) return message(404, "Файл больше не доступен. Напишите нам.");
    const key = `quick-reply-link:${recoveryClientIpKey(request.headers.get("x-forwarded-for"))}`;
    if (!limiter.consume(key, QUICK_REPLY_LINK_RATE)) {
      return message(429, "Слишком много запросов. Попробуйте через несколько минут.", { "Retry-After": "600" });
    }
    try {
      const target = await lookup(createHash("sha256").update(code, "utf8").digest("hex"));
      if (!target) return message(404, "Файл больше не доступен. Напишите нам.");
      const bucket = storage();
      const path = quickReplyObjectPath(target.organizationId, target.blob.id, target.fileName);
      await ensureQuickReplyObject(bucket, path, target.mime, () => blobBytes(target.blob));
      const signed = await bucket.createSignedUrl(path, QUICK_REPLY_CLIENT_LINK_SECONDS);
      if (signed.error || !signed.data) throw new Error("quick_reply_link_sign_failed");
      return new Response(null, { status: 302, headers: { ...HEADERS, Location: signed.data.signedUrl } });
    } catch {
      return message(503, "Файл сейчас не открывается. Попробуйте ещё раз через минуту.");
    }
  };
}
