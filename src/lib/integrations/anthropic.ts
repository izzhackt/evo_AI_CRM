/*
 * Единая точка интеграции с Claude API (правило владельца 04.12.2026: каждый внешний сервис — за одним
 * адаптером). Здесь — адрес API, версия протокола `anthropic-version`, заголовки и один HTTP-запрос.
 * Повторы, таймауты, разбор ответа и ошибки остаются у вызывающего: у ИИ-агентов и у Эви они разные.
 *
 * Ключи раздельные и сюда не читаются из окружения: агенты передают `EVO_ANTHROPIC_API_KEY`,
 * Эви — `EVO_EVI_ANTHROPIC_API_KEY`. Ключ не попадает ни в ошибки, ни в журнал.
 */

export const ANTHROPIC_API_BASE_URL = "https://api.anthropic.com";
export const ANTHROPIC_API_VERSION = "2023-06-01";

export type AnthropicHeaders = Readonly<Record<string, string>>;

/** Заголовки запроса: ключ, версия протокола, JSON и, если задан, `anthropic-beta`. */
export function anthropicHeaders(apiKey: string, beta?: string): AnthropicHeaders {
  return Object.freeze({
    "x-api-key": apiKey,
    "anthropic-version": ANTHROPIC_API_VERSION,
    ...(beta ? { "anthropic-beta": beta } : {}),
    "content-type": "application/json",
  });
}

export type AnthropicRequest = Readonly<{
  fetch: typeof fetch;
  url: string;
  method: "GET" | "POST";
  headers: AnthropicHeaders;
  /** Уже сериализованное тело; без него запрос уходит без тела. */
  body?: string;
  timeoutMs: number;
  cache?: RequestCache;
}>;

/** Один запрос без повторов: таймаут — `AbortSignal.timeout`, ошибка сети или таймаута уходит вызывающему. */
export function sendAnthropicRequest(request: AnthropicRequest): Promise<Response> {
  const send = request.fetch; // called unbound, like a plain `fetch(...)`: no `this` is passed to the transport
  return send(request.url, {
    method: request.method,
    headers: request.headers,
    ...(request.body === undefined ? {} : { body: request.body }),
    signal: AbortSignal.timeout(request.timeoutMs),
    ...(request.cache === undefined ? {} : { cache: request.cache }),
  });
}
