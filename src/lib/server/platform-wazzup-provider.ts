import "server-only";

import {
  WazzupApiError,
  createWazzupClient,
  resolveWazzupApiKey,
  type WazzupClient,
} from "./platform-wazzup-client.ts";

/**
 * Отправка текста сотрудника (или PDF из быстрых ответов) в чат Wazzup за тем же интерфейсом провайдера, что и WAHA (`PlatformWahaProvider.sendText`):
 * цепочка ручной отправки (авторизация, захват, запись результата) одна, меняется только вызов провайдера. Единственный
 * адаптер Wazzup - `platform-wazzup-client.ts`; здесь только перевод исходов в «не ушло» и «неизвестно».
 *
 * `failed` - Wazzup сообщение не принял (повтор безопасен, сотрудник нажмёт «Отправить» ещё раз); `unknown` - сообщение могло
 * уйти (обрыв, таймаут, 5xx, ответ без messageId, повтор crmMessageId): автоповтора нет, сотрудник проверяет чат.
 * Коды - слова из закрытого списка, без текста ответа Wazzup.
 */
export type PlatformWazzupProviderErrorCode =
  | "configuration_invalid"
  | "file_unavailable"
  | "invalid_request"
  | "message_rejected"
  | "provider_authentication_failed"
  | "provider_forbidden"
  | "provider_rate_limited"
  | "provider_rejected"
  | "provider_timeout"
  | "provider_network_failure"
  | "provider_unavailable"
  | "provider_malformed_response"
  | "provider_message_ambiguous";

export class PlatformWazzupProviderError extends Error {
  readonly code: PlatformWazzupProviderErrorCode;
  readonly disposition: "failed" | "unknown";

  constructor(code: PlatformWazzupProviderErrorCode, disposition: "failed" | "unknown") {
    super("Wazzup provider operation failed.");
    this.name = "PlatformWazzupProviderError";
    this.code = code;
    this.disposition = disposition;
  }
}

export type PlatformWazzupProviderMessage = Readonly<{
  providerMessageId: string;
  providerObservedAt: string;
}>;

export type PlatformWazzupProvider = Readonly<{
  sendText(input: Readonly<{
    channelId: string;
    chatId: string;
    text: string;
    /** Идемпотентность на стороне Wazzup (60 секунд): идентификатор работы в очереди. */
    crmMessageId: string;
  }>): Promise<PlatformWazzupProviderMessage>;
  sendFile(input: Readonly<{
    channelId: string;
    chatId: string;
    contentUri: string;
    crmMessageId: string;
  }>): Promise<PlatformWazzupProviderMessage>;
}>;

function translate(error: unknown): PlatformWazzupProviderError {
  if (error instanceof PlatformWazzupProviderError) return error;
  if (error instanceof RangeError) return new PlatformWazzupProviderError("invalid_request", "failed");
  if (!(error instanceof WazzupApiError)) return new PlatformWazzupProviderError("provider_message_ambiguous", "unknown");
  switch (error.kind) {
    case "unauthorized": return new PlatformWazzupProviderError("provider_authentication_failed", "failed");
    case "forbidden": return new PlatformWazzupProviderError("provider_forbidden", "failed");
    case "rate_limited": return new PlatformWazzupProviderError("provider_rate_limited", "failed");
    // Тот же crmMessageId в течение 60 секунд: первое сообщение, возможно, ушло, а его messageId мы не получили.
    case "bad_request":
      return error.code === "REPEATED_CRM_MESSAGE_ID"
        ? new PlatformWazzupProviderError("provider_message_ambiguous", "unknown")
        : new PlatformWazzupProviderError("message_rejected", "failed");
    case "http_error": return new PlatformWazzupProviderError("provider_rejected", "failed");
    case "server": return new PlatformWazzupProviderError("provider_unavailable", "unknown");
    case "timeout": return new PlatformWazzupProviderError("provider_timeout", "unknown");
    case "network": return new PlatformWazzupProviderError("provider_network_failure", "unknown");
    case "invalid_response": return new PlatformWazzupProviderError("provider_malformed_response", "unknown");
  }
}

export function createPlatformWazzupProvider(
  client: WazzupClient,
  now: () => Date = () => new Date(),
): PlatformWazzupProvider {
  async function sent(call: () => Promise<{ messageId: string }>): Promise<PlatformWazzupProviderMessage> {
    try {
      const { messageId } = await call();
      return Object.freeze({ providerMessageId: messageId, providerObservedAt: now().toISOString() });
    } catch (error) {
      throw translate(error);
    }
  }
  return Object.freeze({
    sendText: (input) => sent(() => client.sendMessage(input)),
    sendFile: (input) => sent(() => client.sendFile(input)),
  });
}

type KeyRpcClient = Parameters<typeof resolveWazzupApiKey>[0];

/**
 * Провайдер организации: ключ Sidecar берётся из Vault (`platform.wazzup_api_key_resolve_v1`) в момент отправки и нигде не
 * хранится. Нет ключа или он негоден - `configuration_invalid` (сообщение не отправлялось).
 */
export async function resolvePlatformWazzupProvider(
  serviceClient: KeyRpcClient,
  organizationId: string,
): Promise<PlatformWazzupProvider> {
  const resolved = await resolveWazzupApiKey(serviceClient, organizationId);
  if (!resolved.ready) throw new PlatformWazzupProviderError("configuration_invalid", "failed");
  return createPlatformWazzupProvider(createWazzupClient({ apiKey: resolved.apiKey }));
}
